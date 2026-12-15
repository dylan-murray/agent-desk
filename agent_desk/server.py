"""Local agent dashboard. Python standard library only."""
from agent_desk.paths import DATA_DIR, PROJECT_DIR, STATIC_DIR
from agent_desk.local_transport import desk_url, workspace_key
import argparse
import atexit
import hashlib
import json
import os
import re
import secrets
import shlex
import subprocess
import socketserver
import sys
import threading
import time
import http.server
from http.server import SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote
from agent_desk.terminals import TerminalManager, input_event, resize_event
from agent_desk.terminal_stream import TerminalStream
from agent_desk import websocket
from agent_desk.projects import discover_projects, create_directory
from agent_desk.workflow_runtime import WorkflowRuntime
from agent_desk.event_bus import EventError, MAX_BYTES
from agent_desk import desk_tokens, pane_guard, skill_harnesses, tool_registration, web_pages
from agent_desk.conversation_bridge import ConversationBridge
from agent_desk.launchers import python_command
from agent_desk.special_agents import SpecialAgents, launch_payload
from agent_desk.tool_runtime import ToolRuntime
from agent_desk.plugins import BUNDLED, Plugins
from scripts.control_mailbox import Mailbox
from agent_desk.coordinator_runtime import CoordinatorRuntime
from agent_desk.annotations import AnnotationStore
from agent_desk.feedback_delivery import submit_annotations, submit_feedback, drain_feedback, feedback_status, cancel_feedback
from agent_desk.feedback_history import archive_feedback
from agent_desk.remote_connections import (RemoteConnections, prerequisites as remote_prerequisites,
                                  saved_connections as remote_saved, save_connection as remote_save,
                                  delete_connection as remote_delete)
from agent_desk.remote_environments import RemoteEnvironments
from agent_desk.launch_profiles import remote_native
from agent_desk import accounts, model_router
from agent_desk.desks import Desks
from agent_desk.pane_editor import PaneEdits
from agent_desk import pane_files
from agent_desk.pull_requests import PullRequests
from agent_desk.inbox_cleared import InboxCleared
from agent_desk import desk_templates, saved_desks


class ThreadingHTTPServer(http.server.ThreadingHTTPServer):
    desktop = False

    @property
    def workspace_key(self):
        return self.server_port

    @property
    def desk_url(self):
        return desk_url(self.server_port)

    def server_bind(self):
        # http.server names the bound address with socket.getfqdn, which stalls for about
        # 35 seconds where reverse DNS is slow (GitHub's macOS runners, some VPNs). Loopback needs no name.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]
REMOTES = RemoteEnvironments()
atexit.register(REMOTES.close)
CONNECTIONS = RemoteConnections()
CONVERSATIONS = ConversationBridge(DATA_DIR)
TOOL_RUNTIME = ToolRuntime()
PLUGINS = Plugins(TOOL_RUNTIME.roots, BUNDLED, DATA_DIR / 'plugins.json')
PLUGIN_SDK = STATIC_DIR / 'plugin-sdk'
# Plugin pages are served under a path only the desk page learns. Their own requests carry no origin or
# referrer a server could check, so the path itself is what keeps other sites from loading them.
PLUGIN_KEY = secrets.token_urlsafe(18)

ROOT = Path(__file__).resolve().parents[1]
SPECIAL_AGENTS = SpecialAgents(DATA_DIR / 'special-agents.sqlite3')
WORKFLOWS = WorkflowRuntime()
TOKEN = secrets.token_urlsafe(32)
TERMINAL_TOKEN = secrets.token_urlsafe(32)
# Local helpers get their own token, kept in an owner-only file. The page's token never touches disk,
# so the two can be told apart: see pane_guard.
HELPER_TOKEN = secrets.token_urlsafe(32)


class DeskTerminals:
    """The terminals, with at most the Settings limit running on any one desk. Every launch goes
    through here, coordinators' workers included, and a terminal started on a named desk is
    placed there before the lock is released, so the next launch counts it on the right desk."""
    def __init__(self, terminals):
        self.terminals = terminals
        self.lock = threading.Lock()
        self.desktop_paused = False

    def __getattr__(self, name):
        return getattr(self.terminals, name)

    def launch(self, payload, coordinator=None, desk=None):
        with self.lock:
            if self.desktop_paused:
                raise ValueError('Desktop launches are paused during shutdown recovery')
            rows = self.terminals.list()
            # Not a real ID: it stands in for the new terminal, which, without a desk, follows its parent.
            arriving = dict(id='\0launching', parent_id=payload.get('parent_id'))
            desks = DESKS.annotate([*rows, arriving])
            target = desk or arriving['desk']
            limit = DESKS.terminal_limit()
            if sum(row['exit_code'] is None and row['desk'] == target for row in rows) >= limit:
                name = next(d['name'] for d in desks if d['id'] == target)
                raise ValueError(f'{limit} terminals are already running on {name}. Stop one before launching another.')
            session = self.terminals.launch(payload, coordinator=coordinator)
            if desk:
                DESKS.place([session.id], desk)
            return session


TERMINALS = DeskTerminals(TerminalManager())
MAILBOX = Mailbox()
COORDINATORS = CoordinatorRuntime(DATA_DIR / 'coordinators.sqlite3', TERMINALS, MAILBOX)
atexit.register(COORDINATORS.close)
atexit.register(TERMINALS.close)
SESSIONS = {}
DESKS = Desks(DATA_DIR / 'desks.json')
# Templates are kept per port, like desks: each app's desk keeps its own.
TEMPLATES = desk_templates.DeskTemplates(DATA_DIR / 'desk-templates.json')
PANE_EDITS = PaneEdits()
PULL_REQUESTS = PullRequests(DATA_DIR / 'pull-requests.sqlite3', legacy=DATA_DIR / 'pull-requests.json')
# The terminal supervisor's restart records for this port, which saving a desk reads.
SESSION_RECORDS = DATA_DIR / 'terminal-sessions-4310.json'
# The other Agent Desk app's saved desks, which this one can import (read only).
PEER = saved_desks.Peer.of(4310)
LOCK = threading.Lock()
STATES = {'working', 'needs_input', 'idle', 'completed', 'error', 'unknown'}
FEEDBACK_FILE = DATA_DIR / 'feedback.json'
# The annotation tool is the annotate-anything npm package, served from the checkout's node_modules in development.
ANNOTATOR_SCRIPT = PROJECT_DIR / 'node_modules' / 'annotate-anything' / 'dist' / 'annotate-anything.iife.js'
# A backend the desktop app owns never offers it: the tool is for developing the desk in a browser.
DESKTOP = False
DEVELOPMENT = True
SKILL_UIS_FILE = DATA_DIR / 'skill-uis.json'
PROTECTED_PANES = pane_guard.ProtectedPanes(DATA_DIR / 'protected-panes.json')
# Requests that read from or act on one session, named by its id (submit-feedback: target_id).
PANE_WRITES = ('/api/terminals/input', '/api/terminals/rename', '/api/terminals/stop',
               '/api/coordinators/message', '/api/coordinators/close', '/api/coordinators/pause',
               '/api/coordinators/submit-feedback', '/api/coordinators/submit-annotations')
INBOX_CLEARED = InboxCleared(DATA_DIR / 'inbox.sqlite3', legacy=DATA_DIR / 'inbox-cleared.json')
SKILL_UIS_LOCK = threading.Lock()




def read_skill_uis():
    return json.loads(SKILL_UIS_FILE.read_text()) if SKILL_UIS_FILE.exists() else []


def skill_ui_url(text, desk_port):
    """Whether a tool's address is a local page on a port other than the desk's."""
    try:
        if isinstance(desk_port, str):
            url = urlparse(text)
            if url.scheme != 'agent-tool' or url.path not in ('', '/') or url.query or url.fragment:
                return False
            return any(item and item.get('url') == text and item.get('transport') == 'unix-http-v1'
                       for item in (TOOL_RUNTIME.read_record(p) for p in TOOL_RUNTIME.state.glob('*.json')))
        url = urlparse(text)
        return bool(url.scheme == 'http' and url.hostname in ('127.0.0.1', 'localhost') and url.port
                    and url.port != desk_port and not url.username and not url.password)
    except (ValueError, AttributeError, TypeError):
        return False


def register_skill_ui(payload, desk_port):
    ui_id = payload.get('id')
    if not isinstance(ui_id, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', ui_id):
        raise ValueError('Invalid skill UI ID')
    for key in ('title', 'skill', 'url'):
        if not isinstance(payload.get(key), str) or not 0 < len(payload[key]) <= 2000:
            raise ValueError('Invalid ' + key)
    for key in ('agent_id', 'context'):
        if key in payload and (not isinstance(payload[key], str) or len(payload[key]) > 10000):
            raise ValueError('Invalid ' + key)
    if not skill_ui_url(payload['url'], desk_port):
        raise ValueError('UI must use a separate local HTTP port on 127.0.0.1 or localhost')
    item = {k: payload[k] for k in ('id', 'title', 'skill', 'url', 'agent_id', 'context') if k in payload}
    item.update(updated=time.time(), endpoint=f'/apps/{ui_id}')
    with SKILL_UIS_LOCK:
        records = {record['id']: record for record in read_skill_uis()}
        # Relaunching from Tools does not name an owner; keep the pane the tool belongs to.
        if 'agent_id' not in item and records.get(ui_id, {}).get('agent_id'):
            item['agent_id'] = records[ui_id]['agent_id']
        records[ui_id] = item
        SKILL_UIS_FILE.parent.mkdir(parents=True, exist_ok=True)
        temp = SKILL_UIS_FILE.with_suffix('.tmp')
        temp.write_text(json.dumps(list(records.values()), indent=2) + '\n')
        os.replace(temp, SKILL_UIS_FILE)
    return item


def annotations():
    """The page's annotate-anything notes."""
    return AnnotationStore(FEEDBACK_FILE, archive=archive_feedback)


def annotations_available():
    """Whether this server offers the annotation tool to the page."""
    return DEVELOPMENT and not DESKTOP and ANNOTATOR_SCRIPT.is_file()


def process_directories(pids):
    """Batch cwd lookup on macOS; inaccessible or exited processes stay unknown."""
    if not pids:
        return {}
    directories = {}
    try:
        result = subprocess.run(['lsof', '-a', '-p', ','.join(map(str, pids)), '-d', 'cwd', '-Fn'],
                                capture_output=True, text=True, timeout=3)
        pid = None
        for line in result.stdout.splitlines():
            if line.startswith('p') and line[1:].isdigit():
                pid = int(line[1:])
            elif line.startswith('n/') and pid in pids:
                directories[pid] = line[1:]
    except (OSError, subprocess.SubprocessError):
        pass
    for pid in pids:
        if pid not in directories:
            try:
                directories[pid] = os.readlink(f'/proc/{pid}/cwd')
            except OSError:
                pass
    return directories


def review_agents():
    """The coding agents a pane's review can ask for a second opinion: one per account Agent Desk has, run on that
    account's login. Only the variable that points the CLI at its config folder is passed, never any other setting."""
    found = []
    for row in accounts.accounts():
        variable = accounts.HARNESSES[row['harness']][0]
        if row['harness'] in ('codex', 'claude', 'grok', 'opencode', 'pi'):
            found.append(dict(id=row['id'], label=row['label'], harness=row['harness'],
                              env={variable: str(accounts.config_folder(row['id']))} if row['config_dir'] and variable else {}))
    # Grok, OpenCode and Pi have one login by default, which accounts() lists only when more are added.
    for harness in ('grok', 'opencode', 'pi'):
        if not any(row['id'] == harness for row in found):
            found.append(dict(id=harness, label=accounts.SINGLE[harness], harness=harness, env={}))
    return found


def folder_context(cwd):
    if not cwd:
        return dict(cwd=None, repo=None, project='Folder unavailable')
    path = Path(cwd)
    repo = None
    for parent in (path, *path.parents):
        try:
            if (parent / '.git').exists():
                repo = str(parent)
                break
        except OSError:
            continue
    return dict(cwd=cwd, repo=repo, project=Path(repo or cwd).name or cwd)


def discover():
    """Process existence alone never implies a semantic agent state."""
    result = subprocess.run(['ps', '-axo', 'pid=,comm='], capture_output=True, text=True, timeout=3)
    agents = []
    for line in result.stdout.splitlines():
        parts = line.strip().split(None, 1)
        if len(parts) != 2:
            continue
        pid, command = parts
        name = Path(command).name.lower()
        harness = next((h for h in ('codex', 'claude', 'grok', 'opencode', 'cortex', 'cursor-agent') if name in (h, h + '.exe')), None)
        if harness:
            agents.append(dict(id='process-' + pid, name=accounts.SINGLE.get(harness, harness.title()) + ' session', harness=harness,
                               status='unknown', task='Task unavailable — connect an event adapter',
                               project='Folder unavailable', pid=int(pid), source='discovered', updated=None,
                               events=[], question=None))
    directories = process_directories({a['pid'] for a in agents})
    for agent in agents:
        agent.update(folder_context(directories.get(agent['pid'])))
    return agents


def ingest(payload):
    agent_id = payload.get('id')
    if not isinstance(agent_id, str) or not re.fullmatch(r'[\w.-]{1,100}', agent_id):
        raise ValueError('id must contain 1–100 letters, numbers, underscores, periods, or hyphens')
    status = payload.get('status', 'unknown')
    if status not in STATES:
        raise ValueError('Invalid status')
    for field in ('name', 'harness', 'task', 'project', 'message', 'question', 'cwd'):
        if field in payload and (not isinstance(payload[field], str) or len(payload[field]) > 10000):
            raise ValueError(field + ' must be a string of at most 10000 characters')
    if 'parent_id' in payload and payload['parent_id'] is not None and (not isinstance(payload['parent_id'],str) or not re.fullmatch(r'[\w.-]{1,100}',payload['parent_id'])):
        raise ValueError('Invalid parent agent ID')
    if 'pid' in payload and (type(payload['pid']) is not int or payload['pid'] < 1):
        raise ValueError('pid must be a positive integer')
    with LOCK:
        previous = SESSIONS.get(agent_id, {})
        parent = payload.get('parent_id',previous.get('parent_id'))
        visited = {agent_id}
        cursor = parent
        while cursor:
            if cursor in visited:raise ValueError('Parent relationship would create a cycle')
            visited.add(cursor);cursor = SESSIONS.get(cursor,{}).get('parent_id')
        agent = dict(id=agent_id, name=agent_id, harness='custom', task='Untitled task',
                     project='Local workspace', events=[], question=None, **{})
        agent.update(previous)
        agent.update({k: payload[k] for k in ('name', 'harness', 'task', 'project', 'pid', 'question', 'parent_id') if k in payload})
        if 'cwd' in payload:
            if not os.path.isabs(payload['cwd']):
                raise ValueError('cwd must be an absolute path')
            agent.update(folder_context(payload['cwd']))
            if 'project' in payload:
                agent['project'] = payload['project']
        agent.update(status=status, source='adapter', updated=time.time())
        if status != 'needs_input':
            agent['question'] = None
        event = dict(time=time.time(), message=payload.get('message', 'Status changed to ' + status))
        agent['events'] = (agent['events'] + [event])[-100:]
        SESSIONS[agent_id] = agent
        return agent


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def send_json(self, value, status=200):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def address_string(self):
        return 'local-desktop' if self.server.desktop else super().address_string()

    def log_request(self, code='-', size='-'):
        # Panes and lists poll API reads several times a second; log what changes state or fails.
        if self.command == 'GET' and self.path.startswith('/api/') and isinstance(code, int) and code < 400:
            return
        # Plugin pages are served under the desk's secret plugin path, which stays out of the log.
        if self.path.startswith('/plugins/'):
            return
        super().log_request(code, size)

    def request_origin(self):
        return 'agent-desk://app' if self.server.desktop else 'http://' + self.headers.get('Host', '')

    def allowed_host(self):
        if self.server.desktop:
            return self.headers.get('Host') == 'app'
        return self.headers.get('Host') in (f'127.0.0.1:{self.server.workspace_key}', f'localhost:{self.server.workspace_key}')

    def content_security_policy(self):
        """Only the desk's own files may run as script, so injected markup cannot.

        Styles stay inline-capable (xterm and pane layout set them); web panes may
        frame any http(s) page the user opens. No other page may frame the desk.
        """
        port = self.server.workspace_key
        return '; '.join((
            "default-src 'self'",
            "script-src 'self'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:",
            "font-src 'self' data:",
            ("connect-src 'self'" if self.server.desktop else f"connect-src 'self' ws://127.0.0.1:{port} ws://localhost:{port}"),
            "frame-src 'self' http: https:",
            "media-src 'self' blob: data:",
            "worker-src 'none'",
            "object-src 'none'",
            "base-uri 'none'",
            "form-action 'self'",
            "frame-ancestors 'self'",
        ))

    def plugin_policy(self, name):
        """A plugin page runs sandboxed in an opaque origin: scripts only from its own folder and the plugin
        library, no network at all, nothing it can frame or submit to. It reaches the desk only by messages."""
        origin = self.request_origin()
        own = f'{origin}/plugins/{PLUGIN_KEY}/{name}/ {origin}/plugins/{PLUGIN_KEY}/sdk/'
        return '; '.join((
            'sandbox allow-scripts',
            "default-src 'none'",
            f'script-src {own}',
            f"style-src {own} 'unsafe-inline'",
            f'img-src {own} data:',
            f'font-src {own}',
            "connect-src 'none'",
            "frame-src 'none'",
            "worker-src 'none'",
            "object-src 'none'",
            "form-action 'none'",
            "base-uri 'none'",
            f'frame-ancestors {origin}',
        ))

    def end_headers(self):
        # No other page may frame the desk (clickjacking into terminals) or load its
        # responses as scripts, images or styles (config.js would otherwise leak).
        policy, self.plugin_csp = getattr(self, 'plugin_csp', None), None
        # Without this, browsers reuse page scripts by guesswork and show an old UI after an update.
        if getattr(self, 'revalidate', False):
            self.revalidate = False
            self.send_header('Cache-Control', 'no-cache')
        self.send_header('Content-Security-Policy', policy or self.content_security_policy())
        self.send_header('X-Frame-Options', 'SAMEORIGIN')
        # A plugin page's own scripts come from an opaque origin, which counts as another origin.
        self.send_header('Cross-Origin-Resource-Policy', 'cross-origin' if policy else 'same-origin')
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    def foreign_browser_request(self):
        """A browser request started by another site or another localhost port.

        Browsers label every request with Sec-Fetch-Site; other ports on
        127.0.0.1/localhost count as same-site, so both are refused. Only a plain
        top-level navigation to a page is let through, so a link to the desk still
        opens it. CLIs, adapters and webhooks send no Sec-Fetch headers.
        """
        site = self.headers.get('Sec-Fetch-Site')
        if site is None:
            # Browsers without these labels (Safari before 16.4) still say where a request came
            # from. Tools send neither header.
            own = self.request_origin()
            origin, referer = self.headers.get('Origin'), self.headers.get('Referer')
            if origin is not None:
                site = 'same-origin' if origin == own else 'cross-site'
            elif referer is not None:
                site = 'same-origin' if referer == own or referer.startswith(own + '/') else 'cross-site'
        if site not in ('cross-site', 'same-site'):
            return False
        navigation = (self.command == 'GET' and self.headers.get('Sec-Fetch-Mode') == 'navigate'
                      and self.headers.get('Sec-Fetch-Dest') == 'document')
        # A sandboxed plugin page has an opaque origin, so its own scripts and styles arrive as cross-site.
        # They are let through on the secret plugin path, which no other site knows.
        if self.command == 'GET' and urlparse(self.path).path.startswith(f'/plugins/{PLUGIN_KEY}/'):
            return False
        return not navigation or urlparse(self.path).path.startswith('/api/')

    def do_HEAD(self):
        if not self.allowed_host() or self.foreign_browser_request():
            return self.send_json({'error': 'Forbidden'}, 403)
        return super().do_HEAD()

    def do_GET(self):
        if not self.allowed_host():
            return self.send_json({'error': 'Invalid host'}, 403)
        if self.foreign_browser_request():
            return self.send_json({'error': 'Cross-site requests are not allowed'}, 403)
        if remote_native() and not self.terminal_authorized():
            return self.send_json({'error': 'Remote runtime authentication required'}, 403)
        route = urlparse(self.path).path
        if self.server.desktop and not self.terminal_authorized():
            return self.send_json({'error': 'Desktop authorization required'}, 403)
        if route.startswith('/api/desktop/'):
            from agent_desk.desktop_backend import lifecycle_request
            import sys
            return lifecycle_request(self, sys.modules[__name__])
        if route == '/api/event-bus':
            if not self.terminal_authorized():
                return self.send_json({'error': 'Terminal authentication required'}, 403)
            return self.send_json(WORKFLOWS.events.snapshot())
        if route == '/api/remote-node/info' and remote_native():
            from agent_desk.remote_node import info
            return self.send_json(info())
        if route == '/api/terminal-auth':
            if self.server.desktop:
                return self.send_json({'error': 'Desktop user tokens are not served to renderers'}, 403)
            # Only the desk's own page gets the token over HTTP: a browser marks its
            # same-origin fetches, and nothing else can read them. Local helpers read
            # the owner-only token file instead.
            origin = self.headers.get('Origin')
            if origin and origin != self.request_origin():
                return self.send_json({'error': 'Invalid origin'}, 403)
            own = self.request_origin()
            # Safari before 16.4 sends no Sec-Fetch-Site; its page is known by the Referer instead.
            older_browser = self.headers.get('Sec-Fetch-Site') is None and (self.headers.get('Referer') or '').startswith(own + '/')
            if self.headers.get('Sec-Fetch-Site') != 'same-origin' and not older_browser:
                return self.send_json({'error': 'The terminal token is only served to the desk page; local helpers read '
                                       + str(desk_tokens.token_path('terminal', self.server.workspace_key))}, 403)
            return self.send_json({'token': TERMINAL_TOKEN, 'cwd': str(ROOT.resolve())})
        if route == '/api/coordinators':
            if not self.terminal_authorized():
                return self.send_json({'error':'Terminal authentication required'},403)
            identity=parse_qs(urlparse(self.path).query).get('id',[None])[0]
            node = REMOTES.identity(identity)
            if node:
                from urllib.parse import urlencode
                try:return self.send_json(REMOTES.request(node, '/api/coordinators?' + urlencode({'id': identity.split(':', 2)[2]})))
                except ValueError as error:return self.send_json({'error':str(error)}, 502)
            snapshot = COORDINATORS.snapshot(identity)
            snapshot['coordinators'] += REMOTES.records('coordinators')
            return self.send_json(snapshot)
        if route == '/api/web-pages/check':
            if not self.terminal_authorized():
                return self.send_json({'error': 'Terminal authentication required'}, 403)
            try:
                return self.send_json(web_pages.check(parse_qs(urlparse(self.path).query).get('url', [''])[0], 'http://' + self.headers['Host']))
            except ValueError as exc:
                return self.send_json({'error': str(exc)}, 400)
        if route == '/api/projects':
            if not self.terminal_authorized():
                return self.send_json({'error': 'Terminal authentication required'}, 403)
            roots = parse_qs(urlparse(self.path).query).get('root')
            if roots and (len(roots) != 1 or not Path(roots[0]).is_absolute() or not Path(roots[0]).is_dir()):
                return self.send_json({'error': 'Choose an existing absolute search folder'}, 400)
            return self.send_json(discover_projects(roots))
        if route == '/api/coordinator-events':
            if not self.terminal_authorized():
                return self.send_json({'error': 'Terminal authentication required'}, 403)
            query=parse_qs(urlparse(self.path).query)
            if query.get('task'):
                if REMOTES.identity(query['task'][0]):return self.send_json({'tasks':[t for t in REMOTES.records('tasks') if t['id']==query['task'][0]]})
                try:return self.send_json({'tasks':[MAILBOX.get(self.server.desk_url,query['task'][0])]})
                except ValueError as error:return self.send_json({'error':str(error)},404)
            return self.send_json({'event_delivery': True, 'native_grok_terminal': True, 'supported_harnesses': ['codex','claude','grok'], 'tasks': REMOTES.records('tasks') + MAILBOX.events(self.server.desk_url)})
        if route == '/api/terminals/stream':
            # WebSockets are exempt from CORS, so check the origin here; the token arrives as the first message.
            origin = self.headers.get('Origin')
            if origin is not None and origin != self.request_origin():
                return self.send_json({'error': 'Invalid origin'}, 403)
            problem = websocket.upgrade_error(self.headers)
            if problem:
                return self.send_json({'error': problem}, 426)
            return TerminalStream(websocket.accept(self), TERMINALS, TERMINAL_TOKEN).serve()
        if route == '/api/terminals/output':
            if not self.terminal_authorized():
                return self.send_json({'error': 'Terminal authentication required'}, 403)
            try:
                query = parse_qs(urlparse(self.path).query)
                identity = query.get('id', [''])[0]
                refused = self.pane_refusal(identity, write=False)
                if refused:
                    return self.send_json({'error': refused}, 403)
                node = REMOTES.identity(identity)
                if node:
                    from urllib.parse import urlencode
                    return self.send_json(REMOTES.request(node, '/api/terminals/output?' + urlencode({'id': identity.split(':',2)[2], 'cursor': query.get('cursor',['0'])[0]})))
                cursor = int(query.get('cursor', ['0'])[0])
                if cursor < 0:
                    raise ValueError('Invalid cursor')
                return self.send_json(TERMINALS.output(query.get('id', [''])[0], cursor))
            except ValueError as exc:
                return self.send_json({'error': str(exc)}, 400)
        if route in ('/api/workflows','/api/workflows/logs'):
            if not self.terminal_authorized():
                return self.send_json({'error': 'Terminal authentication required'}, 403)
            try:
                if route.endswith('/logs'):
                    return self.send_json(WORKFLOWS.logs(parse_qs(urlparse(self.path).query).get('id',[''])[0]))
                return self.send_json(WORKFLOWS.snapshot())
            except (ValueError,OSError) as exc:
                return self.send_json({'error': str(exc)},400)
        if route == '/api/special-agents':
            if not self.terminal_authorized():
                return self.send_json({'error': 'Terminal authentication required'}, 403)
            SPECIAL_AGENTS.reconcile({t['id'] for t in TERMINALS.list() if t['exit_code'] is None})
            snapshot = SPECIAL_AGENTS.snapshot()
            # Each card shows its schedule, and Delete says what it removes with the automation.
            for role in snapshot['roles']:
                role['uses'] = WORKFLOWS.automation_uses(role['id'])
            return self.send_json(snapshot)
        if route == '/api/tool-launchers':
            if not self.terminal_authorized():
                return self.send_json({'error': 'Terminal authentication required'}, 403)
            return self.send_json({'launchers': [{k:v for k,v in item.items() if k not in ('script','args')} for item in TOOL_RUNTIME.catalog()]})
        if route == '/api/pull-requests':
            if not self.terminal_authorized():
                return self.send_json({'error': 'Terminal authentication required'}, 403)
            return self.send_json(PULL_REQUESTS.snapshot())
        if route == '/api/inbox/cleared':
            return self.send_json({'keys': INBOX_CLEARED.keys()})
        if route == '/api/skill-uis':
            try:
                with SKILL_UIS_LOCK:
                    # The file is checked again on the way out: the page frames these addresses.
                    return self.send_json({'uis': [dict(ui, **TOOL_RUNTIME.status(ui['id'])) for ui in read_skill_uis()
                                                   if isinstance(ui, dict) and skill_ui_url(ui.get('url'), self.server.workspace_key)]})
            except (OSError, ValueError):
                return self.send_json({'error': 'Could not read skill UI registry'}, 500)
        if route.startswith('/apps/'):
            ui_id = route.removeprefix('/apps/').rstrip('/')
            with SKILL_UIS_LOCK:
                exists = any(item['id'] == ui_id for item in read_skill_uis())
            if not exists:
                return self.send_json({'error': 'Skill UI not registered'}, 404)
            self.path = '/index.html'
            return super().do_GET()
        if route == '/api/plugins':
            return self.send_json({'plugins': [dict(plugin, entry=f"/plugins/{PLUGIN_KEY}/{plugin['id']}/{plugin['entrypoint']}") if 'entrypoint' in plugin else plugin
                                               for plugin in PLUGINS.public()]})
        if route.startswith('/plugins/'):
            return self.plugin_asset(route)
        if route == '/annotate-anything.js':
            try:
                body = ANNOTATOR_SCRIPT.read_bytes() if annotations_available() else None
            except OSError:
                body = None
            if body is None:
                return self.send_json({'error': 'The annotation tool is not installed; run npm ci in the checkout'}, 404)
            self.send_response(200)
            self.send_header('Content-Type', 'application/javascript')
            self.send_header('Cache-Control', 'no-cache')
            self.end_headers()
            self.wfile.write(body)
            return
        if route == '/config.js':
            body = ('window.AGENT_DESK_CONFIG=' + json.dumps({'development': DEVELOPMENT, 'annotations': annotations_available(), 'terminal_limit': DESKS.terminal_limit(), 'home': os.path.realpath(Path.home()), 'accounts': [{k: a[k] for k in ('id', 'harness', 'name', 'label')} for a in accounts.accounts()], 'control_command': python_command(ROOT / 'scripts' / 'agent_control.py', 'agent-desk-control') + ' --desk ' + shlex.quote(self.server.desk_url)}) + ';').encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/javascript')
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)
            return
        if route == '/api/skills':
            try:
                return self.send_json(skill_harnesses.list_skills())
            except OSError:
                return self.send_json({'error': 'Could not read local skills'}, 500)
        if route == '/api/skills/discover':
            if not self.terminal_authorized():
                return self.send_json({'error':'Terminal authentication required'},403)
            try:
                root=parse_qs(urlparse(self.path).query).get('root',[None])[0]
                return self.send_json(skill_harnesses.find_local_skills(root))
            except (OSError,ValueError) as exc:
                return self.send_json({'error':str(exc)},400)
        if route == '/api/feedback':
            if not DEVELOPMENT:
                return self.send_json({'error': 'Development tools are disabled'}, 404)
            try:
                return self.send_json(annotations().read())
            except (OSError, ValueError):
                return self.send_json({'error': 'Could not read workspace feedback'}, 500)
        if route == '/api/agents':
            try:
                processes = [] if remote_native() else discover()
                with LOCK:
                    reported = [dict(a) for a in SESSIONS.values()]
                by_pid = {a['pid']: a for a in processes}
                for agent in reported:
                    detected = by_pid.get(agent.get('pid'))
                    if detected and not agent.get('cwd'):
                        agent.update({k: detected[k] for k in ('cwd', 'repo')})
                        if agent.get('project') == 'Local workspace':
                            agent['project'] = detected['project']
                hidden = COORDINATORS.hidden_workers() | SPECIAL_AGENTS.hidden_terminals()
                managed = [a for a in TERMINALS.list() if a['id'] not in hidden]
                for agent in managed:
                    agent.update(folder_context(agent['cwd']))
                    agent['pull_request'] = PULL_REQUESTS.status(agent['repo'], agent['id'])
                    if agent['exit_code'] is None and (problem := PULL_REQUESTS.problem(agent['repo'])):
                        agent['pull_request_problem'] = problem
                    if hidden_prs := PULL_REQUESTS.hidden_urls(agent['id']):
                        agent['pull_requests_hidden'] = hidden_prs
                    if agent['id'] in PROTECTED_PANES:
                        agent['protected'] = True
                known_pids = {a.get('pid') for a in reported} | TERMINALS.child_pids()
                internal = MAILBOX.subagents(self.server.desk_url, {a['id'] for a in managed if a['exit_code'] is None})
                for agent in internal:
                    agent.update(folder_context(agent['cwd']))
                every = REMOTES.records('agents') + COORDINATORS.agents() + managed + internal + reported + [a for a in processes if a['pid'] not in known_pids]
                return self.send_json({'agents': every, 'desks': DESKS.annotate(every), 'terminal_limit': DESKS.terminal_limit()})
            except (OSError, subprocess.SubprocessError) as exc:
                return self.send_json({'error': str(exc)}, 500)
        if route.startswith('/api/'):
            return self.send_json({'error': 'Not found'}, 404)
        self.revalidate = True
        return super().do_GET()

    def terminal_authorized(self):
        origin = self.headers.get('Origin')
        return (self.allowed_host() and
                (origin is None or origin == self.request_origin()) and
                any(secrets.compare_digest(self.headers.get('X-Agent-Desk-Terminal', '').encode(), token.encode())
                    for token in (TERMINAL_TOKEN, HELPER_TOKEN)))

    def at_the_desk(self):
        """Whether this request comes from the desk page rather than a local helper."""
        return secrets.compare_digest(self.headers.get('X-Agent-Desk-Terminal', '').encode(), TERMINAL_TOKEN.encode())

    def pane_refusal(self, target, write=True):
        """Why this caller may not reach a session, or None. The page may reach all of them."""
        if self.at_the_desk() or not isinstance(target, str):
            return None
        def parent_of(identity):
            try:
                return TERMINALS.get(identity).parent_id
            except ValueError:
                return None
        protected = PROTECTED_PANES
        if REMOTES.identity(target):
            # A remote runtime keeps its own lock list and reports it with each session.
            protected = PROTECTED_PANES.ids | {a['id'] for a in REMOTES.records('agents') if a.get('protected')}
        return pane_guard.refusal(target, protected, self.headers.get('X-Agent-Desk-Pane'), parent_of, write)

    def set_readouts(self):
        # Pane processes authenticate with their own pane's token, never the desk-wide ones.
        origin = self.headers.get('Origin')
        if not self.allowed_host() or origin not in (None, self.request_origin()):
            return self.send_json({'error': 'Invalid host or origin'}, 403)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 8192:
                raise ValueError('Request must contain 1–8192 bytes')
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload, dict):
                raise ValueError('Expected an object')
            try:
                session = TERMINALS.get(payload.get('id'))
            except ValueError:
                return self.send_json({'error': 'Terminal not found; it may have been closed'}, 404)
            authorization = self.headers.get('Authorization', '')
            shown = session.set_readouts(authorization.removeprefix('Bearer ') if authorization.startswith('Bearer ') else None, payload)
            return self.send_json({'ok': True, 'readouts': shown})
        except PermissionError as exc:
            return self.send_json({'error': str(exc)}, 403)
        except (ValueError, TypeError) as exc:
            return self.send_json({'error': str(exc)}, 400)
        except OSError as exc:
            return self.send_json({'error': 'Terminal supervisor unavailable: ' + str(exc)}, 503)

    def pane_editor(self):
        origin = self.headers.get('Origin')
        if not self.allowed_host() or origin not in (None, self.request_origin()):
            return self.send_json({'error': 'Invalid host or origin'}, 403)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 400000:
                raise ValueError('Request must contain 1–400000 bytes')
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload, dict):
                raise ValueError('Expected an object')
            terminal = payload.get('id')
            try:
                session = TERMINALS.get(terminal)
            except ValueError:
                return self.send_json({'error': 'Terminal not found; it may have been closed'}, 404)
            authorization = self.headers.get('Authorization', '')
            try:
                session.verify_pane_token(authorization.removeprefix('Bearer ') if authorization.startswith('Bearer ') else None)
            except ValueError as exc:
                return self.send_json({'error': 'Restart Agent Desk\'s terminal supervisor to edit in the page (' + str(exc) + ')'}, 501)
            action = self.path.rsplit('/', 1)[-1]
            if action == 'open':
                return self.send_json(PANE_EDITS.open(terminal, payload.get('name'), payload.get('text')))
            if action == 'wait':
                return self.send_json(PANE_EDITS.wait(terminal, payload.get('edit'), 25))
            if action == 'abandon':
                return self.send_json(PANE_EDITS.abandon(terminal, payload.get('edit')))
            return self.send_json({'error': 'Not found'}, 404)
        except PermissionError as exc:
            return self.send_json({'error': str(exc)}, 403)
        except LookupError as exc:
            return self.send_json({'error': str(exc)}, 409)
        except (ValueError, TypeError) as exc:
            return self.send_json({'error': str(exc)}, 400)
        except OSError as exc:
            return self.send_json({'error': 'Terminal supervisor unavailable: ' + str(exc)}, 503)

    def plugin_asset(self, route):
        key, _, rest = route.removeprefix('/plugins/').partition('/')
        name, _, relative = rest.partition('/')
        found = None
        if not secrets.compare_digest(key.encode(), PLUGIN_KEY.encode()):
            pass
        elif name == 'sdk':
            kind = {'.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8'}.get(Path(relative).suffix)
            target = PLUGIN_SDK / Path(relative).name
            found = (target, kind) if kind and Path(relative).name == relative and target.is_file() else None
        else:
            found = PLUGINS.asset(name, unquote(relative))
        if not found:
            return self.send_json({'error': 'Not found'}, 404)
        body = found[0].read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', found[1])
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-cache')
        self.plugin_csp = self.plugin_policy(name)
        self.end_headers()
        self.wfile.write(body)

    def pane_files(self, payload):
        try:
            cwd = TERMINALS.get(payload.get('id')).cwd
        except ValueError:
            return self.send_json({'error': 'Files open here only for terminals running on this machine'}, 404)
        action = self.path.rsplit('/', 1)[-1]
        try:
            if action == 'list':
                return self.send_json(pane_files.listing(cwd, payload.get('folder')))
            if action == 'read':
                return self.send_json(pane_files.read(cwd, payload.get('path')))
            if action == 'write':
                return self.send_json(pane_files.write(cwd, payload.get('path'), payload.get('text'), payload.get('version')))
            if action == 'changes':
                return self.send_json(pane_files.changes(cwd, payload.get('folder')))
            if action == 'branch':
                return self.send_json(pane_files.branch(cwd))
        except PermissionError as exc:
            return self.send_json({'error': str(exc)}, 403)
        except (FileNotFoundError, FileExistsError) as exc:
            return self.send_json({'error': str(exc)}, 409)
        except OSError as exc:
            return self.send_json({'error': exc.strerror or str(exc)}, 409)
        return self.send_json({'error': 'Not found'}, 404)

    def pane_review(self, payload):
        identity, name = payload.get('id'), payload.get('name')
        try:
            cwd = TERMINALS.get(identity).cwd
        except ValueError:
            return self.send_json({'error': 'Review opens here only for terminals running on this machine'}, 404)
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 120:
            raise ValueError('Name the session the review reports to')
        extra = ['--agent-name', name.strip(), '--session-id', identity, '--follow-pr', '--reviewers', json.dumps(review_agents())]
        # review_bridge uses the workspace's own transport, including the desktop Unix socket.
        bridge = [sys.executable, str(PROJECT_DIR / 'scripts' / 'review_bridge.py'), self.server.desk_url]
        extra += ['--feedback-adapter', 'command', '--feedback-command', json.dumps(bridge)]
        item = TOOL_RUNTIME.launch('code-review', cwd, 'pane-review-' + hashlib.sha256(identity.encode()).hexdigest()[:24], extra=extra)
        item = register_skill_ui({k: v for k, v in item.items() if k in ('id', 'title', 'skill', 'url', 'context')} | {'agent_id': identity}, self.server.workspace_key)
        return self.send_json(dict(item, **TOOL_RUNTIME.status(item['id'])))

    def human_event_action(self):
        # Browser-mediated activation is separate from agent-friendly save APIs.
        # Like the rest of this local app, this is not a boundary against a hostile local process.
        return (self.terminal_authorized() and
                (not self.server.desktop or self.at_the_desk()) and
                self.headers.get('Origin') == self.request_origin() and
                self.headers.get('Sec-Fetch-Site') == 'same-origin')

    def event_webhook(self):
        identity = self.path.removeprefix('/api/event-bus/webhook/')
        authenticated = False
        try:
            if not self.allowed_host() or (not self.server.desktop and self.client_address[0] not in ('127.0.0.1', '::1')) or self.headers.get('Origin') is not None:
                raise EventError('Webhook requires a loopback adapter request without a browser Origin', 403)
            authorization = self.headers.get('Authorization', '')
            token = authorization[7:] if authorization.startswith('Bearer ') else ''
            WORKFLOWS.events.authenticate(identity, token)
            authenticated = True
            if self.headers.get('Content-Type', '').split(';')[0].strip().lower() != 'application/json':
                raise EventError('Use Content-Type: application/json', 415)
            try:
                size = int(self.headers.get('Content-Length', '0'))
            except ValueError:
                raise EventError('Invalid request size') from None
            if self.headers.get('Transfer-Encoding') or not 0 < size <= MAX_BYTES:
                raise EventError('Expected a JSON body of at most 32 KiB', 413)
            try:
                payload = json.loads(self.rfile.read(size))
            except (ValueError, RecursionError):
                raise EventError('Malformed JSON event') from None
            with WORKFLOWS.lock:
                if self.server.desktop and self.server.paused:
                    raise EventError('Desktop shutdown is paused; resume or finish shutdown from the app menu', 409)
                result = WORKFLOWS.events.ingest(identity, payload)
            return self.send_json(result, 200 if result['duplicate'] else 202)
        except EventError as exc:
            if authenticated:WORKFLOWS.events.error(identity, str(exc), seen=True)
            return self.send_json({'error': str(exc)}, exc.status)

    def do_POST(self):
        if self.path.startswith('/api/event-bus/webhook/'):
            if self.foreign_browser_request():
                return self.send_json({'error': 'Cross-site requests are not allowed'}, 403)
            return self.event_webhook()
        # A pane's own processes (its $EDITOR, its readouts) hold only that pane's token, which these routes check.
        pane_route = self.path == '/api/readouts' or self.path.startswith('/api/pane-editor/')
        if self.server.desktop:
            if not (pane_route or self.terminal_authorized()):
                return self.send_json({'error': 'Desktop authorization required'}, 403)
            if self.path.startswith('/api/desktop/'):
                from agent_desk.desktop_backend import lifecycle_request
                import sys
                return lifecycle_request(self, sys.modules[__name__])
            if self.server.paused:
                return self.send_json({'error': 'Previous shutdown is incomplete. Resume or finish shutdown from the app menu.'}, 409)
        if self.foreign_browser_request():
            return self.send_json({'error': 'Cross-site requests are not allowed'}, 403)
        if self.path == '/api/readouts':
            return self.set_readouts()
        if self.path.startswith('/api/pane-editor/'):
            return self.pane_editor()
        if self.path.startswith('/api/event-bus/') or self.path.startswith('/api/remote/') or self.path.startswith('/api/accounts/') or self.path.startswith('/api/conversations/') or self.path.startswith('/api/terminals/') or self.path == '/api/projects/create' or self.path.startswith('/api/inbox/') or self.path.startswith('/api/pull-requests/') or self.path.startswith('/api/tools/') or self.path.startswith('/api/special-agents/') or self.path.startswith('/api/skills/') or self.path.startswith('/api/workflows/') or self.path.startswith('/api/coordinator-events/') or self.path.startswith('/api/coordinators/') or self.path.startswith('/api/model-router/') or self.path.startswith('/api/desks/') or self.path.startswith('/api/editor/') or self.path.startswith('/api/files/') or self.path.startswith('/api/plugins/'):
            if not self.terminal_authorized():
                return self.send_json({'error': 'Terminal authentication required'}, 403)
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size <= (3000000 if self.path in ('/api/editor/finish', '/api/files/write') else 1200000 if self.path in ('/api/desks/template-import', '/api/desks/template-save') else 100000):
                    raise ValueError('Invalid request size')
                payload = json.loads(self.rfile.read(size))
                if not isinstance(payload, dict):
                    raise ValueError('Expected an object')
                if self.path.startswith('/api/event-bus/'):
                    actions = {'save-source': WORKFLOWS.events.save_source,
                               'toggle-source': lambda p: WORKFLOWS.events.toggle_source(p.get('id'), p.get('enabled')),
                               'delete-source': lambda p: WORKFLOWS.events.delete_source(p.get('id')),
                               'rotate-token': lambda p: WORKFLOWS.events.rotate_token(p.get('id'))}
                    action = actions.get(self.path.rsplit('/', 1)[-1])
                    if not action:return self.send_json({'error': 'Not found'}, 404)
                    result = action(payload)
                    if result.get('token'):
                        route = '/api/event-bus/webhook/' + result['id']
                        result['connection'] = dict(workspace=self.server.desk_url,
                                                    url=('http://app' if self.server.desktop else self.server.desk_url) + route,
                                                    socket=str(self.server.socket_path) if self.server.desktop else None)
                    return self.send_json(result)
                if self.path == '/api/accounts/list':return self.send_json({'accounts': accounts.listing()})
                if self.path == '/api/accounts/save':return self.send_json(accounts.save_account(payload))
                if self.path == '/api/accounts/delete':return self.send_json(accounts.delete_account(payload))
                if self.path == '/api/conversations/list':return self.send_json(CONVERSATIONS.catalog(payload.get('offset',0)))
                if self.path == '/api/conversations/import':return self.send_json(CONVERSATIONS.import_source(payload))
                if self.path == '/api/conversations/prepare':return self.send_json(CONVERSATIONS.prepare(payload))
                if self.path == '/api/remote/nodes':
                    return self.send_json({'nodes': REMOTES.list()})
                if self.path == '/api/remote/attach':
                    if remote_native():raise ValueError('Nested remote runtimes are not supported')
                    return self.send_json(REMOTES.attach(CONNECTIONS.consume(payload)))
                if self.path == '/api/terminals/protect' and not self.at_the_desk():
                    return self.send_json({'error': 'Only the user, at the desk, can change which sessions are protected'}, 403)
                # Checked before a remote request is forwarded: the bridge itself may do anything.
                if self.path in PANE_WRITES:
                    refused = self.pane_refusal(payload.get('target_id' if self.path.endswith(('/submit-feedback', '/submit-annotations')) else 'id'))
                    if refused:
                        return self.send_json({'error': refused}, 403)
                node = REMOTES.identity(payload.get('id')) or payload.get('remote_node')
                if node and self.path.startswith(('/api/coordinators/', '/api/terminals/', '/api/coordinator-events/')):
                    # Desks are this desk's, not the remote's: place what it starts here.
                    desk = DESKS.desk_for(payload.pop('desk')) if 'desk' in payload else None
                    result = REMOTES.request(node, self.path, payload)
                    if self.path == '/api/terminals/protect' and REMOTES.identity(payload.get('id')):
                        PROTECTED_PANES.set(payload.get('id'), payload.get('protected'))
                    if desk and self.path in ('/api/coordinators/create', '/api/terminals/launch'):
                        result = placed(result, desk)
                    return self.send_json(result)
                if self.path == '/api/remote/prerequisites':
                    return self.send_json(remote_prerequisites())
                if self.path == '/api/remote/test-environment':
                    return self.send_json(CONNECTIONS.test_runtime(payload))
                if self.path == '/api/remote/test':
                    return self.send_json(CONNECTIONS.test(payload))
                if self.path == '/api/remote/connections':
                    return self.send_json({'connections': remote_saved()})
                if self.path == '/api/remote/connections/save':
                    return self.send_json(remote_save(payload))
                if self.path == '/api/remote/connections/delete':
                    return self.send_json(remote_delete(payload))
                if self.path == '/api/remote/connect':
                    desk = DESKS.desk_for(payload.pop('desk', None))
                    return self.send_json(CONNECTIONS.connect(payload, TERMINALS, desk) | {'desk': desk})
                if self.path.startswith('/api/coordinators/'):
                    action=self.path.rsplit('/',1)[-1]
                    if action=='feedback-status':return self.send_json(feedback_status(COORDINATORS,payload))
                    if action=='cancel-feedback':return self.send_json(cancel_feedback(COORDINATORS,payload))
                    if action=='submit-feedback':return self.send_json(submit_feedback(COORDINATORS,payload))
                    if action=='submit-annotations':return self.send_json(submit_annotations(COORDINATORS,annotations(),payload))
                    if action=='create':
                        desk = DESKS.desk_for(payload.pop('desk', None))
                        return self.send_json(placed(COORDINATORS.create(payload), desk))
                    if action=='rename':return self.send_json(COORDINATORS.rename(payload))
                    if action=='message':return self.send_json(COORDINATORS.message(payload))
                    if action=='cancel-delivery':return self.send_json(COORDINATORS.cancel_delivery(payload))
                    if action=='publish-check':return self.send_json(COORDINATORS.publish_check(payload))
                    if action=='hooks':return self.send_json(COORDINATORS.hooks(payload))
                    if action=='reviewers':return self.send_json(COORDINATORS.reviewers(payload))
                    if action=='second-opinion':return self.send_json(COORDINATORS.second_opinion(payload))
                    if action=='review-projects':return self.send_json(COORDINATORS.review_projects(payload))
                    if action=='save-review-project':return self.send_json(COORDINATORS.save_review_project(payload))
                    if action=='save-hook':return self.send_json(COORDINATORS.save_hook(payload))
                    if action=='configure':return self.send_json(COORDINATORS.configure(payload))
                    if action=='close':return self.send_json(COORDINATORS.close_conversation(payload.get('id')))
                    if action=='reopen':return self.send_json(COORDINATORS.reopen(payload.get('id')))
                    if action=='models':
                        from agent_desk.coordinator_models import model_options
                        return self.send_json(model_options(payload.get('profile')))
                    if action=='pause':return self.send_json(COORDINATORS.pause(payload.get('id')))
                    if action=='attach-worker':return self.send_json(COORDINATORS.attach_worker(payload.get('id'),payload.get('worker_id')))
                    if action=='review-worker':return self.send_json(COORDINATORS.review_worker(payload))
                    if action=='retire-worker':return self.send_json(COORDINATORS.retire_worker(payload))
                    if action=='resume-worker':return self.send_json(COORDINATORS.resume_worker(payload))
                    if action=='context':return self.send_json(COORDINATORS.context_state(payload.get('id')) | {'watches':COORDINATORS.watches(payload.get('id'))})
                    if action=='retrieve':return self.send_json(COORDINATORS.retrieve(payload.get('id'),payload.get('reference',''),payload.get('query',''),payload.get('offset',0)))
                    if action=='save-memory':return self.send_json(COORDINATORS.save_memory(payload))
                    if action=='delete-memory':return self.send_json(COORDINATORS.delete_memory(payload))
                    if action=='quota' and remote_native():
                        return self.send_json({'state':'unsupported','label':'Remote','windows':[],'message':'Remote harness credentials are used here. Local account quota is not queried; per-turn token usage remains available.'})
                    if action=='quota':return self.send_json(COORDINATORS.account_quota.read(COORDINATORS.get(payload.get('id'))['profile'],refresh=payload.get('refresh') is True))
                    if action=='configure-reader':return self.send_json(COORDINATORS.configure_reader(payload))
                    if action=='analyze':
                        c=COORDINATORS.get(payload.get('id'))
                        return self.send_json(COORDINATORS.analyze_files(c,payload.get('question'),payload.get('paths'), 'helper-'+secrets.token_hex(12),COORDINATORS.stopping))
                    if action=='watch-pr':return self.send_json(COORDINATORS.watch_pr(payload))
                    if action=='stop-watch':return self.send_json(COORDINATORS.stop_watch(payload))
                    return self.send_json({'error':'Not found'},404)
                if self.path.startswith('/api/model-router/'):
                    return self.send_json(model_router_action(self.path.rsplit('/', 1)[-1], payload))
                if self.path == '/api/desks/limit' and not self.at_the_desk():
                    return self.send_json({'error': 'Only the user, at the desk, can change how many terminals a desk holds'}, 403)
                # A template can run any command it holds, so only the person at the desk saves, imports, starts or deletes one.
                if self.path in ('/api/desks/template-save', '/api/desks/template-import', '/api/desks/template-start', '/api/desks/template-delete') and not self.at_the_desk():
                    return self.send_json({'error': 'Only the user, at the desk, can change or start desk templates'}, 403)
                if self.path.startswith('/api/desks/'):
                    return self.send_json(desk_action(self.path.rsplit('/', 1)[-1], payload, self.pane_refusal))
                if self.path.startswith('/api/plugins/'):
                    if not self.at_the_desk():
                        return self.send_json({'error': 'Only you, at the desk, can approve a plugin'}, 403)
                    if self.path == '/api/plugins/approve':
                        return self.send_json(PLUGINS.approve(payload.get('id'), payload.get('digest')))
                    if self.path == '/api/plugins/revoke':
                        PLUGINS.revoke(payload.get('id'))
                        return self.send_json({'ok': True})
                    return self.send_json({'error': 'Not found'}, 404)
                if self.path.startswith('/api/files/'):
                    if not self.at_the_desk():
                        return self.send_json({'error': 'Only the page can open files in a pane\'s editor'}, 403)
                    return self.pane_files(payload)
                if self.path == '/api/editor/pending':
                    return self.send_json(PANE_EDITS.pending(payload.get('since'), 25))
                if self.path == '/api/editor/finish':
                    if not self.at_the_desk():
                        return self.send_json({'error': 'Only the page can finish an edit'}, 403)
                    try:
                        return self.send_json(PANE_EDITS.finish(payload.get('edit'), payload.get('text')))
                    except LookupError as exc:
                        return self.send_json({'error': str(exc)}, 409)
                if self.path.startswith('/api/coordinator-events/'):
                    desk = self.server.desk_url
                    if self.path.endswith('/retry'):
                        return self.send_json(MAILBOX.retry(desk, payload.get('id'), payload.get('controller')))
                    if self.path.endswith('/ack'):
                        return self.send_json(MAILBOX.ack(desk, payload.get('id'), payload.get('controller')))
                    return self.send_json({'error': 'Not found'}, 404)
                if self.path.startswith('/api/workflows/'):
                    actions={'cancel':lambda p:WORKFLOWS.cancel_flow(p.get('id')),'review':WORKFLOWS.review,'save-config':WORKFLOWS.save_config,'save':WORKFLOWS.save_workflow,
                        'run':lambda p:WORKFLOWS.start_flow(p.get('id')),
                        'launch':lambda p:WORKFLOWS.start(p.get('id')),
                        'toggle':lambda p:WORKFLOWS.toggle(p.get('id'),p.get('enabled'),human=self.human_event_action()),
                        'delete':lambda p:WORKFLOWS.delete_workflow(p.get('id')),
                        'delete-config':lambda p:WORKFLOWS.delete_config(p.get('id')),
                        'stop':lambda p:WORKFLOWS.stop(p.get('id'))}
                    action=actions.get(self.path.rsplit('/',1)[-1])
                    if not action:return self.send_json({'error':'Not found'},404)
                    return self.send_json(action(payload))
                if self.path == '/api/special-agents/save':
                    return self.send_json(SPECIAL_AGENTS.save_role(payload))
                if self.path == '/api/skills/preview':
                    return self.send_json(skill_harnesses.skill_document(payload))
                if self.path == '/api/skills/create':
                    return self.send_json(skill_harnesses.create_skill(payload))
                if self.path == '/api/skills/sync':
                    return self.send_json(skill_harnesses.make_available_everywhere())
                if self.path == '/api/skills/add':
                    return self.send_json(skill_harnesses.add_local_skill(payload.get('path')))
                if self.path == '/api/special-agents/delete':
                    identity = SPECIAL_AGENTS.text(payload, 'id', 100)
                    SPECIAL_AGENTS.check_deletable(identity)
                    uses = WORKFLOWS.automation_uses(identity)
                    # Its schedules go only when the person deleting it was shown them and agreed.
                    if uses['configs'] and payload.get('remove_schedules') is not True:
                        raise ValueError('Workflows still use this automation (' + ', '.join(sorted({c['name'] for c in uses['configs']})[:3]) + '). Delete it from Automations to remove those too.')
                    released = WORKFLOWS.release_automation(identity) if uses['configs'] else None
                    return self.send_json(SPECIAL_AGENTS.delete_role(identity) | {'released': released})
                if self.path == '/api/special-agents/finding':
                    return self.send_json(SPECIAL_AGENTS.publish(payload))
                if self.path == '/api/special-agents/review':
                    return self.send_json(SPECIAL_AGENTS.review(payload))
                if self.path == '/api/special-agents/report':
                    return self.send_json(SPECIAL_AGENTS.report(payload))
                if self.path == '/api/special-agents/context':
                    return self.send_json(SPECIAL_AGENTS.run_context(payload.get('run_id')))
                if self.path in ('/api/special-agents/launch', '/api/special-agents/follow-up'):
                    follow_up = None
                    if self.path == '/api/special-agents/follow-up':
                        # A reply is the user's instruction for the next pass, so only the page sends one.
                        if not self.at_the_desk():
                            return self.send_json({'error': 'Only the page can reply to a report'}, 403)
                        report, follow_up = SPECIAL_AGENTS.follow_up(payload)
                        role = SPECIAL_AGENTS.role(report['role_id'])
                    else:
                        role = SPECIAL_AGENTS.role(SPECIAL_AGENTS.text(payload, 'id', 100))
                    desk = DESKS.desk_for(payload.get('desk'))
                    SPECIAL_AGENTS.close_completed(TERMINALS)
                    live = {t['id'] for t in TERMINALS.list() if t['exit_code'] is None}
                    SPECIAL_AGENTS.reconcile(live)
                    if any(r['role_id'] == role['id'] and r['terminal_id'] in live for r in SPECIAL_AGENTS.snapshot()['runs']):
                        raise ValueError('This role still has a running terminal. Open or stop it before another pass.')
                    run = SPECIAL_AGENTS.start_run(role['id'],payload.get('event_context'),follow_up)
                    try:
                        session = TERMINALS.launch(launch_payload(role, run, self.server.desk_url, ROOT, payload.get('event_context')), desk=desk).info()
                    except Exception as exc:
                        SPECIAL_AGENTS.update_run(run['id'], 'failed', str(exc))
                        raise
                    session = session | {'desk': desk}
                    SPECIAL_AGENTS.update_run(run['id'], 'running', terminal_id=session['id'])
                    return self.send_json(dict(session=session, run_id=run['id']))
                if self.path == '/api/tools/pane-review':
                    if not self.at_the_desk():
                        return self.send_json({'error': 'Only the page can open a pane\'s review'}, 403)
                    return self.pane_review(payload)
                if self.path == '/api/tools/launch':
                    item = TOOL_RUNTIME.launch(payload.get('skill'), payload.get('target'), payload.get('id'), payload.get('title'))
                    # Launching from Skills names the agent session the tool is opened beside.
                    owner = {'agent_id': payload['agent_id']} if payload.get('agent_id') else {}
                    item = register_skill_ui({k:v for k,v in item.items() if k in ('id','title','skill','url','context')} | owner, self.server.workspace_key)
                    return self.send_json(dict(item, **TOOL_RUNTIME.status(item['id'])))
                if self.path == '/api/tools/stop':
                    return self.send_json(TOOL_RUNTIME.stop(payload.get('id','')))
                if self.path == '/api/tools/forget':
                    identity = payload.get('id','')
                    if TOOL_RUNTIME.status(identity)['status'] == 'running':
                        raise ValueError('Stop the tool before removing it')
                    with SKILL_UIS_LOCK:
                        records = [ui for ui in read_skill_uis() if ui['id'] != identity]
                        temp = SKILL_UIS_FILE.with_suffix('.tmp')
                        temp.write_text(json.dumps(records, indent=2) + '\n')
                        os.replace(temp, SKILL_UIS_FILE)
                    return self.send_json({'ok': True})
                if self.path == '/api/pull-requests/review':
                    return self.send_json(PULL_REQUESTS.review(payload))
                if self.path == '/api/pull-requests/failure-log':
                    cwd = TERMINALS.get(payload.get('id', '')).cwd
                    return self.send_json(PULL_REQUESTS.failure_log(cwd, folder_context(cwd)['repo'], payload['id'], payload.get('url')))
                if self.path == '/api/pull-requests/refresh':
                    PULL_REQUESTS.hurry([identity for identity in payload.get('ids') or [] if isinstance(identity, str)])
                    return self.send_json({'ok': True})
                if self.path == '/api/pull-requests/forget':
                    cwd = TERMINALS.get(payload.get('id', '')).cwd
                    return self.send_json(PULL_REQUESTS.forget(payload['id'], payload.get('url'), folder_context(cwd)['repo']))
                if self.path == '/api/pull-requests/unhide':
                    TERMINALS.get(payload.get('id', ''))
                    return self.send_json(PULL_REQUESTS.unhide(payload['id'], payload.get('url')))
                if self.path == '/api/pull-requests/hidden':
                    TERMINALS.get(payload.get('id', ''))
                    return self.send_json(PULL_REQUESTS.hidden(payload['id']))
                if self.path == '/api/pull-requests/history':
                    fields = {key: payload.get(key) for key in ('url', 'session', 'terminal')}
                    if any(value is not None and not isinstance(value, str) for value in fields.values()):
                        raise ValueError('url, session and terminal must be strings')
                    return self.send_json(PULL_REQUESTS.history(**fields, limit=payload.get('limit') or 50))
                if self.path == '/api/inbox/clear-history':
                    return self.send_json({'keys': INBOX_CLEARED.clear(payload.get('keys'))})
                if self.path == '/api/projects/create':
                    return self.send_json(create_directory(payload.get('parent'), payload.get('name')))
                if self.path == '/api/terminals/launch':
                    payload.pop('env', None)
                    # A child started without a desk (agent_control.py launch --parent) is left
                    # unplaced, so it goes, and keeps going, wherever its parent is.
                    desk = DESKS.desk_for(payload.pop('desk', None)) if 'desk' in payload or not payload.get('parent_id') else None
                    # Readouts are opt in per terminal: only this agent is given the set_readouts tool.
                    if payload.pop('readouts', False):
                        if not isinstance(payload.get('argv'), list):
                            raise ValueError('Readouts work with Claude and Codex agents')
                        payload['argv'] = tool_registration.with_readouts(payload['argv'])
                    coordinator = None
                    if payload.get('coordinator_harness') is not None:
                        harness = payload['coordinator_harness']
                        if harness not in ('codex', 'claude', 'grok') or not isinstance(payload.get('argv'), list) or len(payload['argv']) < 2:
                            raise ValueError('Choose Codex, Claude or Grok with an initial coordinator prompt')
                        coordinator = dict(harness=harness, desk=self.server.desk_url, db=str(MAILBOX.path))
                    if coordinator is None:
                        from agent_desk.standalone_agent import launch_payload as standalone_payload
                        payload=standalone_payload(payload)
                    session = TERMINALS.launch(payload, coordinator=coordinator, desk=desk).info()
                    return self.send_json(session | {'desk': desk} if desk else session)
                if self.path == '/api/terminals/protect':
                    TERMINALS.get(payload.get('id', ''))
                    return self.send_json(PROTECTED_PANES.set(payload.get('id'), payload.get('protected')))
                if self.path == '/api/terminals/input':
                    TERMINALS.send(payload.get('id', ''), input_event(payload.get('data')))
                    return self.send_json({'ok': True})
                if self.path == '/api/terminals/resize':
                    TERMINALS.send(payload.get('id', ''), resize_event(payload.get('cols'), payload.get('rows')))
                    return self.send_json({'ok': True})
                session = TERMINALS.get(payload.get('id', ''))
                if self.path == '/api/terminals/rename':
                    return self.send_json(session.rename(payload.get('name')))
                if self.path == '/api/terminals/stop':
                    stop_terminal(session)
                else:
                    return self.send_json({'error': 'Not found'}, 404)
                return self.send_json({'ok': True})
            except (ValueError, TypeError) as exc:
                return self.send_json({'error': str(exc)}, 400)
            except OSError as exc:
                return self.send_json({'error': str(exc)}, 500)
        feedback_route = self.path in ('/api/feedback', '/api/feedback/status')
        if feedback_route and not DEVELOPMENT:
            return self.send_json({'error': 'Development tools are disabled'}, 404)
        # A custom header requires a browser preflight for cross-origin writes.
        # No CORS permissions are served. Also reject an explicitly foreign Origin.
        origin = self.headers.get('Origin')
        local_origin = origin is None or origin == self.request_origin()
        authorized = (self.headers.get('X-Agent-Desk') == 'feedback' and local_origin) if feedback_route else self.headers.get('Authorization') == 'Bearer ' + TOKEN
        if not self.allowed_host() or not authorized:
            return self.send_json({'error': 'A valid adapter token is required'}, 403)
        if self.path not in ('/api/events', '/api/feedback', '/api/feedback/status', '/api/skill-uis'):
            return self.send_json({'error': 'Not found'}, 404)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            limit = 4 * 1024 * 1024 if feedback_route else 65536
            if not 0 < size <= limit:
                raise ValueError(f'Request must contain 1–{limit} bytes')
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload, dict):
                raise ValueError('Expected an object')
            if self.path == '/api/skill-uis':
                return self.send_json(register_skill_ui(payload, self.server.workspace_key))
            if self.path == '/api/feedback/status':
                ids = payload.get('ids') if isinstance(payload.get('ids'), list) else [payload.get('id', payload.get('n'))]
                changed = annotations().set_status(ids, payload.get('status'), payload.get('reply'))
                return self.send_json({'notes': changed} if changed else {'error': 'No matching notes'}, 200 if changed else 404)
            if feedback_route:
                return self.send_json(annotations().sync(payload.get('notes', []), payload.get('deleted', [])))
            return self.send_json(ingest(payload))
        except (ValueError, TypeError) as exc:
            return self.send_json({'error': str(exc)}, 400)
        except OSError:
            return self.send_json({'error': 'Could not save workspace feedback'}, 500)


def placed(agent, desk):
    """Put a just-started agent on the desk it was started from, before any list shows it."""
    DESKS.place([agent['id']], desk)
    return agent | {'desk': desk}


def stop_terminal(session):
    # A coordinator's worker is saved for Resume before it stops; anything else just stops.
    if session.parent_id and session.parent_id in {c['id'] for c in COORDINATORS.snapshot()['coordinators']}:
        COORDINATORS.stop_worker(dict(id=session.parent_id, worker_id=session.id, confirmed=True))
    else:
        session.stop()


def every_agent():
    """Everything a desk can hold, without the slow process discovery /api/agents also does."""
    with LOCK:
        reported = [dict(a) for a in SESSIONS.values()]
    return REMOTES.records('agents') + COORDINATORS.agents() + TERMINALS.list() + reported


def shutdown_desk(payload, refusal=lambda identity: None):
    """Stop the sessions the user was shown for one desk. Only ids that were listed and are
    still on that desk are touched, so nothing started after the confirmation is stopped and
    nothing on another desk ever is. Every session is attempted; failures are reported, not hidden.
    ``refusal`` names sessions this caller may not stop, such as protected ones for a helper."""
    desk, ids = DESKS.desk_for(payload.get('id')), payload.get('ids')
    if not isinstance(ids, list) or len(ids) > 500 or any(not isinstance(i, str) for i in ids):
        raise ValueError('List the sessions to shut down')
    every = every_agent()
    DESKS.annotate(every)
    chosen = [a for a in every if a['id'] in set(ids) and a.get('desk') == desk]
    result = dict(stopped=[], closed=[], skipped=[i for i in ids if i not in {a['id'] for a in chosen}], failed=[])
    # Terminals first, so a coordinator closing afterwards saves workers that have already stopped.
    for agent in sorted(chosen, key=lambda a: bool(a.get('coordinator_workspace'))):
        identity, node = agent['id'], agent.get('remote_node')
        refused = refusal(identity)
        if refused:
            result['failed'].append(dict(id=identity, error=refused))
            continue
        try:
            if agent.get('coordinator_workspace'):
                REMOTES.request(node, '/api/coordinators/close', {'id': identity}) if node else COORDINATORS.close_conversation(identity)
                result['closed'].append(identity)
            elif agent.get('terminal_id') and agent.get('exit_code') is None:
                REMOTES.request(node, '/api/terminals/stop', {'id': identity}) if node else stop_terminal(TERMINALS.get(identity))
                result['stopped'].append(identity)
            else:
                result['skipped'].append(identity)
        except (ValueError, KeyError, OSError) as exc:
            result['failed'].append(dict(id=identity, error=str(exc)))
    return result


def desk_action(action, payload, refusal=lambda identity: None):
    if action == 'create':
        return DESKS.create(payload.get('name'))
    if action == 'rename':
        return DESKS.rename(payload.get('id'), payload.get('name'))
    if action == 'place':
        return DESKS.place(payload.get('ids'), payload.get('desk'))
    if action == 'delete':
        return {'desks': DESKS.delete(payload.get('id'), payload.get('move_to'), every_agent())}
    if action == 'shutdown':
        return shutdown_desk(payload, refusal)
    if action == 'save-preview':
        records = saved_desks.session_records(SESSION_RECORDS)
        return {'sessions': [saved_desks.outcome(records[i]) for i in payload.get('ids') or [] if isinstance(i, str) and i in records]}
    if action == 'save':
        return save_desk(payload, refusal)
    if action == 'reopen':
        return reopen_desk(payload)
    if action == 'peer':
        return {'app': PEER.app, 'desks': PEER.saved()}
    if action == 'import':
        return import_desk(payload)
    if action == 'reopen-preview':
        record = DESKS.saved_record(DESKS.desk_for(payload.get('id')))
        if not record.get('imported'):
            raise ValueError('Only an imported desk is checked before it reopens')
        return {'sessions': saved_desks.reopen_preview(record)}
    if action == 'limit':
        return {'terminal_limit': DESKS.set_terminal_limit(payload.get('limit'))}
    if action.startswith('template'):
        return template_action(action, payload)
    raise ValueError('Unknown desk action')


def template_action(action, payload):
    """Desk templates: what saving one would keep, saving, the list, reviewing one before it
    starts, starting a desk from one, export, import and delete."""
    if action == 'templates':
        return {'templates': TEMPLATES.list()}
    if action in ('template-preview', 'template-save'):
        ids, layout = payload.get('ids'), saved_desks.layout(payload.get('layout'))
        if not isinstance(ids, list) or len(ids) > 500 or any(not isinstance(i, str) for i in ids):
            raise ValueError('List the sessions on the desk')
        records = saved_desks.session_records(SESSION_RECORDS)
        drop = {i for i in payload.get('drop') or [] if isinstance(i, str)}
        name = payload.get('name') if action == 'template-save' else 'Preview'
        template, left, refs = desk_templates.build(name, records, ids, layout, drop, payload.get('prompts'))
        if action == 'template-preview':
            # Each kept terminal by the id the page knows it by, with what will be kept for it.
            from agent_desk.accounts import harness_of
            by_ref = {t['ref']: t for t in template['terminals']}
            sessions = [dict(by_ref[ref], id=i, runs=desk_templates.shown_command(by_ref[ref]),
                             harness=harness_of(by_ref[ref].get('agent')) or by_ref[ref]['kind']) for i, ref in refs.items()]
            return {'sessions': sessions, 'left': left}
        if not template['terminals'] and not template['pages']:
            raise ValueError('Nothing on this desk can be kept in a template')
        return {'template': TEMPLATES.add(template), 'left': left, 'templates': TEMPLATES.list()}
    if action == 'template-delete':
        return {'templates': TEMPLATES.delete(payload.get('id'))}
    if action == 'template-export':
        template = TEMPLATES.get(payload.get('id'))
        return {'file': desk_templates.export_file(template, prompts=payload.get('prompts', True) is True,
                                                    pages=payload.get('pages', True) is True)}
    if action == 'template-import':
        return {'template': TEMPLATES.add(desk_templates.read_file(payload.get('template')), imported=True), 'templates': TEMPLATES.list()}
    if action == 'template-review':
        template = TEMPLATES.get(payload.get('id'))
        return dict(desk_templates.summary(template), sessions=desk_templates.review(template),
                    pages=template['pages'], layout=template['layout'])
    if action == 'template-start':
        return start_template(payload)
    raise ValueError('Unknown desk action')


def start_template(payload):
    """A new desk from a template: every terminal starts fresh in its folder with its command, and the
    page gets the layout to put them in. An agent whose account is missing here waits for the page
    to pick one, or '' to leave it out; a terminal whose folder is gone is reported, not started."""
    template = TEMPLATES.get(payload.get('id'))
    choices = payload.get('accounts') if isinstance(payload.get('accounts'), dict) else {}
    rows = {row['ref']: row for row in desk_templates.review(template)}
    for terminal in template['terminals']:
        row = rows[terminal['ref']]
        if row.get('needs_account') and not row.get('missing_folder') and choices.get(terminal['ref']) != '' and not saved_desks.account_here(choices.get(terminal['ref'])):
            raise ValueError(f'Pick an account for {terminal["name"]}: there is no “{terminal["agent"]}” account here')
    desk = DESKS.create(template['name'] if payload.get('name') is None else payload['name'])
    results = []
    for terminal in template['terminals']:
        ref, name, choice = terminal['ref'], terminal['name'], choices.get(terminal['ref'])
        if rows[ref].get('needs_account') and choice == '':
            continue
        try:
            if rows[ref].get('missing_folder'):
                raise ValueError(f'Its folder {terminal["folder"]} does not exist here')
            launch = desk_templates.launch_of(terminal, choice if rows[ref].get('needs_account') else None)
            session = TERMINALS.launch(launch, desk=desk['id'])
            results.append(dict(id=ref, new_id=session.id, name=name, resumed=False, detail='started fresh'))
        except (ValueError, KeyError, OSError) as exc:
            results.append(dict(id=ref, name=name, error=str(exc)))
    # Web pages get new ids here, so two desks started from one template never share a page.
    pages = {page['ref']: dict(id='web-' + secrets.token_hex(4), url=page['url'], name=page['name']) for page in template['pages']}
    panes = [dict(id=pages[pane['ref']]['id'] if pane['ref'] in pages else pane['ref'], **({'rect': pane['rect']} if 'rect' in pane else {})) for pane in template['panes']]
    layout = dict(layout=template['layout'], panes=panes, pages=list(pages.values()))
    return dict(desk=desk, layout=layout, results=results, desks=DESKS.snapshot())


def import_desk(payload):
    """Copy a desk saved in the other app in as a saved desk here, named as it was or as the page
    renamed it. Nothing starts: reopening it later shows what each terminal comes back as."""
    name, record = PEER.record(payload.get('source'), payload.get('id'))
    origin = f"{payload['source']}/{payload['id']}"
    desk = DESKS.create(name if payload.get('name') is None else payload['name'], saved=saved_desks.imported(record, PEER.app, origin))
    return {'desk': desk, 'desks': DESKS.snapshot()}


def save_desk(payload, refusal=lambda identity: None):
    """Shut a desk down as shutdown_desk does, keeping what reopening it needs: each stopped
    terminal's restart record, the coordinators it closed, and the page's pane layout."""
    from agent_desk.terminal_restore import left_closed
    desk, layout, desks = DESKS.desk_for(payload.get('id')), saved_desks.layout(payload.get('layout')), DESKS.snapshot()
    # Checked before anything stops, as keep() would only refuse after.
    if any(d['id'] == desk and d.get('saved_at') for d in desks):
        raise ValueError('That desk is already saved')
    # A name changed in the dialog is checked and applied before anything stops.
    if payload.get('name') is not None:
        DESKS.rename(desk, payload['name'])
    # Read before stopping: a stopped terminal leaves the supervisor's records. Remote sessions
    # and coordinators are stopped but not kept, since this desk cannot start them again.
    records, local = saved_desks.session_records(SESSION_RECORDS), {c['id'] for c in COORDINATORS.agents()}
    # Sessions left out in the dialog stop with the rest but are not kept. A child cannot reopen
    # without its parent, so leaving one out leaves out its workers too.
    drop = {i for i in payload.get('drop') or [] if isinstance(i, str)}
    while extra := {i for i, item in records.items() if item.get('parent_id') in drop} - drop:
        drop |= extra
    result = shutdown_desk(payload, refusal)
    # Kept only what reopening brings back: no shells, no agents that had exited.
    terminals = [records[i] for i in result['stopped'] if i in records and i not in drop and not left_closed(records[i])]
    closed = [i for i in result['closed'] if i in local and i not in drop]
    DESKS.keep(desk, dict(terminals=terminals, coordinators=closed, layout=layout))
    return result | {'saved': [t['id'] for t in terminals] + closed, 'desks': DESKS.snapshot()}


def reopen_desk(payload):
    """Start a saved desk's terminals as a restart would and reopen its coordinators. Each
    terminal gets a new ID, so the result maps the saved IDs to the new ones for the page."""
    from agent_desk.terminal_restore import left_closed, plan
    desk = DESKS.desk_for(payload.get('id'))
    record = DESKS.saved_record(desk)
    # An imported desk's terminals carry names only; their commands are built from this app's
    # accounts, and one whose account is missing here waits for the page to pick one.
    terminals = saved_desks.relaunch_all(record, payload.get('accounts')) if record.get('imported') else record.get('terminals', [])
    started, results = {}, []
    for item in sorted(terminals, key=lambda item: item.get('created') or 0):
        name = item.get('display_name') or item.get('name') or 'Terminal'
        # A desk saved before shells stopped being kept still has them; they stay closed.
        if left_closed(item):
            continue
        try:
            launch, resumed, detail = plan(item)
            parent = started.get(item.get('parent_id'))
            if parent:
                launch['parent_id'] = parent
            # A child follows its parent; anything else goes on the desk.
            session = TERMINALS.launch(launch, desk=None if parent else desk)
            if item.get('display_name'):
                session.rename(item['display_name'])
            started[item['id']] = session.id
            results.append(dict(id=item['id'], new_id=session.id, name=name, resumed=resumed, detail=detail))
        except (ValueError, KeyError, TypeError, OSError) as exc:
            results.append(dict(id=item['id'], name=name, error=str(exc)))
    for identity in record.get('coordinators', []):
        try:
            name = COORDINATORS.reopen(identity)['name']
            DESKS.place([identity], desk)
            results.append(dict(id=identity, new_id=identity, name=name, resumed=True, detail='reopened coordinator'))
        except ValueError as exc:
            results.append(dict(id=identity, name='Coordinator', error=str(exc)))
    DESKS.unsave(desk)
    return dict(desk=desk, layout=record.get('layout'), results=results, desks=DESKS.snapshot())


def model_router_action(action, payload):
    router = COORDINATORS.model_router
    harness = payload.get('harness') or None
    if harness is not None and harness not in model_router.HARNESS_LABELS:
        raise ValueError('Harness must be claude, codex or grok')
    if action == 'settings':
        return router.status()
    if action == 'save':
        return router.save(payload)
    if action == 'decide':
        return router.decide(payload.get('task'), harness)
    if action == 'launch':
        # Terminal controllers: route the task, then open the matching harness with that model.
        # The task itself is dispatched afterwards so it carries its callback.
        parent_id = payload.get('parent_id')
        # TERMINALS is the supervisor proxy in a running server; its rows carry each terminal's account profile.
        parent = next((t for t in TERMINALS.list() if t['id'] == parent_id), None) if parent_id else None
        routing = router.decide(payload.get('task'), harness)
        profile = model_router.worker_profile(routing['harness'], parent['launch_profile'] if parent else None, remote_native(), routing['account'])
        launch = dict(cwd=payload.get('cwd'), name=payload.get('name') or 'Agent', parent_id=parent_id,
                      argv=model_router.harness_argv(profile, routing['model']), launch_profile=None if profile == 'grok' else profile)
        if not parent_id:
            from agent_desk.standalone_agent import launch_payload as standalone_payload
            launch = standalone_payload(launch)
        session = TERMINALS.launch(launch)
        return dict(session.info(), routing=routing, profile=profile, summary=model_router.summary(routing))
    raise ValueError('Not found')


def main():
    global COORDINATORS, DESKS, DESKTOP, DEVELOPMENT, PEER, PULL_REQUESTS, SESSION_RECORDS, TEMPLATES, TERMINALS
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=4310)
    parser.add_argument('--workspace-id', type=workspace_key, help='Desktop workspace ID; use a private Unix socket instead of TCP')
    parser.add_argument('--production', action='store_true', help='Hide development tools and disable the feedback API')
    parser.add_argument('--attach-only',action='store_true',help='Require an existing terminal supervisor; never create a replacement during a backend restart')
    parser.add_argument('--browser-port', type=int, help="With --workspace-id: own the browser workspace on this port, sharing its terminals and state, and keep serving it there for agents and browser tabs")
    args = parser.parse_args()
    if args.browser_port and not args.workspace_id:
        parser.error('--browser-port requires --workspace-id')
    key = args.browser_port or args.workspace_id or args.port
    if args.workspace_id and not isinstance(args.workspace_id, str):
        parser.error('Desktop workspace ID must be 32 lowercase hex characters')
    browser = None
    if args.workspace_id:
        if args.browser_port:
            # Agents started by the browser desk call back on this port, and holding it
            # keeps a browser server from owning the same workspace at the same time.
            try:
                browser = ThreadingHTTPServer(('127.0.0.1', args.browser_port), Handler)
            except OSError as error:
                raise SystemExit(f'Port {args.browser_port} is in use; stop the browser Agent Desk before opening its workspace here ({error})')
        os.environ['AGENT_DESK_WORKSPACE_ID'] = args.workspace_id
        from agent_desk.desktop_backend import DesktopHTTPServer
        server = DesktopHTTPServer(DATA_DIR, args.workspace_id, Handler)
    else:
        server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    from agent_desk.terminal_owners import TerminalOwners
    TERMINALS = DeskTerminals(TerminalOwners.attach(DATA_DIR, key,start=not args.attach_only))
    TERMINALS.call('hello')
    coordinator_file = 'coordinators.sqlite3' if key == 4310 else f'coordinators-{key}.sqlite3'
    COORDINATORS = CoordinatorRuntime(DATA_DIR / coordinator_file, TERMINALS, MAILBOX)
    DESKS = Desks(DATA_DIR / ('desks.json' if key == 4310 else f'desks-{key}.json'))
    suffix = '' if key == 4310 else f'-{key}'
    TEMPLATES = desk_templates.DeskTemplates(DATA_DIR / f'desk-templates{suffix}.json')
    PULL_REQUESTS = PullRequests(DATA_DIR / f'pull-requests{suffix}.sqlite3', legacy=DATA_DIR / f'pull-requests{suffix}.json',
                                 output=lambda identity, cursor: TERMINALS.output(identity, cursor))
    SESSION_RECORDS = DATA_DIR / f'terminal-sessions-{key}.json'
    PEER = saved_desks.Peer.of(key)
    if key == 4310:
        saved_desks.remember_browser_desk(DATA_DIR)
    atexit.register(COORDINATORS.close)
    DEVELOPMENT = not args.production
    DESKTOP = bool(args.workspace_id)
    WORKFLOWS.desk = desk_url(key)
    COORDINATORS.desk = WORKFLOWS.desk
    COORDINATORS.event_bus = WORKFLOWS.events
    def automation_terminals():
        with SPECIAL_AGENTS.db() as db:return {r[0] for r in db.execute('SELECT terminal_id FROM runs WHERE terminal_id IS NOT NULL')}
    COORDINATORS.attachment_exclusions = automation_terminals
    COORDINATORS.protected_panes = lambda: set(PROTECTED_PANES.ids)
    COORDINATORS.tool_catalog = TOOL_RUNTIME.catalog
    def launch_hook_ui(skill,target,identity,coordinator,extra):
        item=TOOL_RUNTIME.launch(skill,target,identity,extra=extra)
        return register_skill_ui({k:v for k,v in item.items() if k in ('id','title','skill','url','context')} | {'agent_id':coordinator},key)
    COORDINATORS.tool_launcher = launch_hook_ui
    if args.workspace_id and server.paused:
        WORKFLOWS.desktop_paused.set()
        TERMINALS.desktop_paused = True
    cleanup_stop = threading.Event()
    def cleanup_automations():
        while not cleanup_stop.is_set():
            try:
                SPECIAL_AGENTS.collect_handoffs()
                SPECIAL_AGENTS.close_completed(TERMINALS)
            except Exception:
                import logging
                logging.exception('Automation terminal cleanup will retry')
            try:
                if not getattr(server, 'paused', False):drain_feedback(COORDINATORS, delivered=lambda ids, ok: annotations().pick_up(ids) if ok else annotations().reopen_undelivered(ids))
            except Exception:
                import logging
                logging.exception('Queued feedback delivery will retry')
            cleanup_stop.wait(2)
    cleanup_thread = threading.Thread(target=cleanup_automations, daemon=True)
    cleanup_thread.start()
    WORKFLOWS.start_scheduler()
    if not remote_native():
        PULL_REQUESTS.start(lambda: [row | folder_context(row['cwd']) for row in TERMINALS.list()])
    if not args.workspace_id or not server.paused:
        COORDINATORS.start()
    def retire_tool_registrations():
        result = tool_registration.retire()
        for label in result['removed']:
            print(f'Removed the account-wide agent-desk tool server from {label}; readouts are now chosen per terminal', flush=True)
        for error in result['errors']:
            print(f'Could not remove an agent-desk tool server registration: {error}', flush=True)
    # Only the main desk edits account configuration; test and side desks on other ports never do.
    if key == 4310:
        threading.Thread(target=retire_tool_registrations, daemon=True).start()
    desk_tokens.write_token('adapter', key, TOKEN)
    # Local helpers (agent_control, feedback forwarders) read this file; the
    # HTTP endpoint only serves the desk's own page.
    desk_tokens.write_token('terminal', key, HELPER_TOKEN)
    if args.workspace_id:
        server.ready(__import__(__name__, fromlist=['']))
        print('Agent Desk desktop backend ready', flush=True)
        if browser:
            threading.Thread(target=browser.serve_forever, daemon=True).start()
            print(f'Browser workspace → http://127.0.0.1:{args.browser_port}', flush=True)
    else:
        print(f'Agent Desk → http://127.0.0.1:{args.port}', flush=True)
        print(f'Adapter token (this run only): {TOKEN}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        cleanup_stop.set()
        cleanup_thread.join(timeout=15)
        WORKFLOWS.stopping.set()
        if not getattr(server, 'supervisor_drained', False):COORDINATORS.close()
        TERMINALS.close()
        if browser:
            browser.shutdown()
            browser.server_close()
        server.server_close()


if __name__ == "__main__":
    main()
