"""Desk templates: a desk's panes and how each of its terminals starts, kept under a name.

A saved desk (saved_desks.py) brings back the same conversations; a template starts fresh ones.
It keeps each terminal's launch choice the way the New terminal dialog makes it: the agent account
or CLI (with the command and shell mode it ran through, when those are not the usual ones), or a
custom executable with its shell mode, its folder, its arguments and an optional starting prompt; plus the pane layout, sizes and web pages. Templates are kept in the data folder
and can be exported to a file and imported, so a setup can be shared.

Templates omit conversation history and filter common credentials. They are built from the
supervisor's restart records, which carry no environment, and Agent Desk's own additions to a
command (resume flags, the readouts tool server, a continued conversation's hand-off prompt) are
taken out. A terminal whose command looks like it carries a secret is left out rather than kept.
An imported file goes through the same checks, strictly: an unknown field, a bad value or anything
secret-looking refuses the whole file. Starting a template shows every command before it runs.
"""
import json
import os
import re
import secrets
import shlex
import shutil
import threading
import time
from pathlib import Path
from urllib.parse import unquote_plus, urlsplit

from agent_desk.desks import MOST_TERMINALS_PER_DESK, desk_name
from agent_desk.saved_desks import LAYOUTS, PROFILE, _rect

FORMAT, VERSION = 'agent-desk-desk-template', 1
MAX_TEMPLATES = 100
FILE_LIMIT = 1 << 20
MODES = ('direct', '/bin/zsh', '/bin/bash')
TERMINAL_REF, PAGE_REF = re.compile(r'^t[0-9]{1,2}$'), re.compile(r'^p[0-9]{1,2}$')
TEMPLATE_ID = re.compile(r'^tpl-[0-9a-f]{8}$')
CONTROL, LINE_CONTROL = re.compile(r'[\x00-\x1f\x7f]'), re.compile(r'[\x00-\x08\x0b-\x1f\x7f]')
# Patterns for credentials people paste into a command line. They are deliberately broad: a
# template that leaves out one terminal too many is better than a shared file with a key in it.
SECRET_TEXT = (
    (re.compile(r'-----BEGIN [A-Z ]*PRIVATE KEY'), 'a private key'),
    (re.compile(r'\b(?:sk|rk)-(?:[a-z]+-)?[A-Za-z0-9_-]{16,}'), 'an API key'),
    (re.compile(r'\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})'), 'a GitHub token'),
    (re.compile(r'\bxox[abprs]-[A-Za-z0-9-]{10,}'), 'a Slack token'),
    (re.compile(r'\b(?:AKIA|ASIA)[0-9A-Z]{16}\b'), 'an AWS key'),
    (re.compile(r'\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.'), 'a signed token'),
    (re.compile(r'(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{8,}'), 'a bearer token'),
    (re.compile(r'(?i)\b(?:api[_-]?key|access[_-]?key|client[_-]?secret|secret[_-]?key|auth[_-]?token|access[_-]?token|token|password|passwd)\s*[=:]\s*\S'), 'a secret value'),
    (re.compile(r'://[^/\s:@]+:[^/\s@]+@'), 'a password in an address'),
)
# Checked against each argument on its own, and each word inside one, since an argument can be a
# whole shell command (sh -c 'deploy --password …'): a flag that takes a secret, and NAME=value.
SECRET_ARG = (
    (re.compile(r'(?i)^--?(?:api[_-]?key|access[_-]?key|secret|secret[_-]?key|client[_-]?secret|token|auth[_-]?token|access[_-]?token|password|passwd)(?:=|$)'), 'a secret flag'),
    (re.compile(r'^[A-Z_][A-Z0-9_]*=.'), 'an environment value'),
)
SHELL_WORD = re.compile(r'[\s\'"`;&|()<>]+')
PORTABLE_PROMPT = 'Continue portable conversation '


def secret_in(text, argument=False):
    """What kind of secret a string looks like it holds, or None."""
    for pattern, kind in SECRET_TEXT:
        if pattern.search(text):
            return kind
    for word in (text, *SHELL_WORD.split(text)) if argument else ():
        for pattern, kind in SECRET_ARG:
            if pattern.search(word):
                return kind
    return None


def page_secret(url):
    # Query and fragment parameters may be percent-encoded, including in SPA routes.
    decoded = unquote_plus(url)
    if found := secret_in(url) or secret_in(decoded):
        return found
    if urlsplit(url).username is not None:
        return 'credentials in an address'
    if re.search(r'(?i)[?&#;](?:session(?:[_-]?(?:id|key|token))?|sid|auth|code|jwt|sig(?:nature)?|x-amz-signature|refresh[_-]?token|id[_-]?token)=[^&#;]+', decoded):
        return 'a session or credential parameter'
    return None


def portable_folder(path):
    """A folder in the home folder is kept as ~/…, so the template works for someone else's home."""
    home = os.path.realpath(Path.home())
    real = os.path.realpath(path)
    return '~' if real == home else '~/' + os.path.relpath(real, home) if real.startswith(home + os.sep) else real


def local_folder(folder):
    return str(Path.home()) if folder == '~' else str(Path.home() / folder[2:]) if folder.startswith('~/') else folder


def _command_name(executable):
    """A command the supervisor resolved to a path is kept as its name when that is what the name finds."""
    name = Path(executable).name
    return name if shutil.which(name) == executable else executable


def _split(argv):
    """A launch command as the New terminal dialog built it: (mode, command word, arguments)."""
    from agent_desk.standalone_agent import SHELL_MARKER
    argv = [a for a in argv if a != SHELL_MARKER]
    if len(argv) >= 4 and argv[1] == '-lic' and argv[3] == 'agent-desk' and argv[0] in MODES:
        match = re.fullmatch(r'(.+) "\$@"', argv[2])
        word = match.group(1) if match else None
        if word and word.startswith("'"):
            try:
                word = shlex.split(word)[0]
            except (ValueError, IndexError):
                word = None
        if word:
            return argv[0], word, argv[4:]
    return 'direct', _command_name(argv[0]), argv[1:]


def _without_readouts(args, harness):
    """Arguments without the readouts tool server, which Agent Desk adds right after the executable."""
    from agent_desk.tool_registration import NAME, TOOL
    if harness == 'claude' and len(args) >= 4 and args[0] == '--mcp-config' and f'"{NAME}"' in args[1] and args[2] == '--settings' and TOOL in args[3]:
        return args[4:], True
    if harness == 'codex':
        kept, found = list(args), False
        while len(kept) >= 2 and kept[0] == '-c' and kept[1].startswith(f'mcp_servers.{NAME}.'):
            kept, found = kept[2:], True
        return kept, found
    return args, False


def _without_resume(args, harness):
    """Arguments without the flags that pick a conversation: a template starts a new one."""
    if harness == 'codex':
        # A restored Codex terminal ends with `resume <id>` after its other arguments (resume_argv).
        if 'resume' in args:
            index = args.index('resume')
            tail = args[index + 1:]
            return args[:index] + (tail[1:] if tail and (tail[0] == '--last' or not tail[0].startswith('-')) else tail)
        return list(args)
    # Any other harness resumes with --resume <id>, as resume_argv does, unless it names its own flags here.
    takes = {'claude': ('--resume', '--session-id'), 'opencode': ('--session',), 'pi': ('--resume', '--session')}.get(harness, ('--resume',))
    alone = ('--continue', '-c') if harness == 'claude' else ('--continue',)
    kept, skip = [], False
    for index, arg in enumerate(args):
        if skip:
            skip = False
        elif arg in alone or any(arg.startswith(flag + '=') for flag in takes):
            continue
        elif arg in takes:
            skip = index + 1 < len(args) and not args[index + 1].startswith('-')
        else:
            kept.append(arg)
    return kept


def _default_launch(agent):
    """The command and shell mode the New terminal dialog starts an agent with unless changed."""
    from agent_desk.accounts import account
    from agent_desk.launch_profiles import login_shell
    return (agent, login_shell()) if account(agent) else (agent, 'direct')


def _split_prompt(args, harness):
    """An agent's arguments and its starting prompt: written the way prompt_argv writes one, or a
    last argument with spaces that is not a flag's value. Either way the prompt is passed last, so
    which box it lands in never changes what starts."""
    if harness == 'opencode' and '--prompt' in args[:-1]:
        index = args.index('--prompt')
        return args[:index] + args[index + 2:], args[index + 1]
    if args and args[-1] == '--':
        return args[:-1], ''
    if len(args) >= 2 and args[-2] == '--':
        return args[:-2], args[-1]
    if args and re.search(r'\s', args[-1]) and (len(args) == 1 or not args[-2].startswith('-')):
        return args[:-1], args[-1]
    return args, ''


def _without_wrapped_resume(args, harness):
    """A wrapper's arguments without the ones that pick its agent's conversation. Restoring passes
    them after a `--` when there is one, and otherwise as the wrapper's own trailing arguments."""
    if '--' not in args:
        return _without_resume(args, harness)
    split = args.index('--') + 1
    agent = _without_resume(args[split:], harness)
    return args[:split] + agent if agent or not args[split:] else args[:split - 1]


def capture(item):
    """A running terminal's restart record as a template terminal (without its ref), or a reason
    it is left out. Only how it starts is read: never its environment or its conversation."""
    from agent_desk.accounts import SINGLE, account, harness_of
    from agent_desk.terminal_restore import plain_shell
    if item.get('parent_id'):
        return None, 'Started by another session, so it starts with that one'
    name = item.get('display_name') or item.get('name') or 'Terminal'
    name = name if isinstance(name, str) and 1 <= len(name) <= 100 and not CONTROL.search(name) else 'Terminal'
    entry = dict(name=name, folder=portable_folder(item['cwd']))
    mode, word, args = _split(item['argv'])
    profile = item.get('launch_profile')
    agent = profile if profile and account(profile) else Path(word).name if mode == 'direct' and Path(word).name in SINGLE else None
    if plain_shell(item['argv']) or (agent and item.get('agent_exited')):
        return entry | dict(kind='shell', args=[], prompt=''), None
    if agent:
        harness = harness_of(agent)
        args, readouts = _without_readouts(args, harness)
        args = _without_resume(args, harness)
        entry |= dict(kind='agent', agent=agent)
        # An agent run through another shell, an alias or its own install path starts that way again.
        if (word, mode) != _default_launch(agent):
            entry |= dict(command=word, mode=mode)
        if readouts:
            entry['readouts'] = True
    else:
        entry |= dict(kind='custom', command=word, mode=mode)
        # A wrapper an agent ran inside (ollama launch claude) was restored with that agent's resume arguments.
        if item.get('native_harness'):
            args = _without_wrapped_resume(args, item['native_harness'])
    args = [a for a in args if not a.startswith(PORTABLE_PROMPT)]
    args, prompt = _split_prompt(args, harness) if agent else (args, '')
    entry |= dict(args=args, prompt=prompt)
    found = secret_in(entry.get('command', ''), True) or next((kind for a in args if (kind := secret_in(a, True))), None) or secret_in(prompt)
    if found:
        return None, f'Its command looks like it holds {found}, so it is left out'
    # Whatever the command, a template never carries the conversation it was on.
    if isinstance(item.get('native_session'), str) and item['native_session'] and item['native_session'] in json.dumps(entry):
        return None, 'Its command names the conversation it was on, so it is left out'
    return entry, None


def _text(value, field, limit, empty=False, lines=False):
    if not isinstance(value, str) or len(value) > limit or (not empty and not value.strip()):
        raise ValueError(f'{field} must be text of up to {limit} characters')
    if (LINE_CONTROL if lines else CONTROL).search(value):
        raise ValueError(f'{field} has control characters')
    if (kind := secret_in(value)):
        raise ValueError(f'{field} looks like it holds {kind}')
    return value


def _fields(value, allowed, where):
    if not isinstance(value, dict):
        raise ValueError(f'{where} must be an object')
    unknown = sorted(set(value) - set(allowed))
    if unknown:
        raise ValueError(f'{where} has an unknown field “{unknown[0]}”')


def _clean_command(value, where):
    command, mode = value.get('command'), value.get('mode')
    if mode not in MODES:
        raise ValueError(f'{where} must run directly or in /bin/zsh or /bin/bash')
    _text(command, f'{where}’s command', 2000)
    if (found := secret_in(command, True)):
        raise ValueError(f'{where}’s command looks like it holds {found}')
    if mode != 'direct' and not (re.fullmatch(r'[A-Za-z_][A-Za-z0-9_.-]*', command) or command.startswith('/')):
        raise ValueError(f'{where}: in a shell, the command must be one name or an absolute path')
    return dict(command=command, mode=mode)


def clean_terminal(value):
    """One template terminal, checked field by field."""
    from agent_desk.accounts import harness_of
    _fields(value, ('ref', 'name', 'kind', 'folder', 'agent', 'command', 'mode', 'args', 'prompt', 'readouts'), 'A terminal')
    ref = value.get('ref')
    if not isinstance(ref, str) or not TERMINAL_REF.match(ref):
        raise ValueError('A terminal has an invalid ref')
    name = _text(value.get('name'), f'Terminal {ref}’s name', 100)
    where = f'Terminal “{name}”'
    kind = value.get('kind')
    if kind not in ('shell', 'agent', 'custom'):
        raise ValueError(f'{where} must be a shell, an agent or a custom executable')
    folder = _text(value.get('folder'), f'{where}’s folder', 4096)
    if not os.path.isabs(local_folder(folder)) or '/../' in folder + '/':
        raise ValueError(f'{where}’s folder must be an absolute path or start with ~/')
    clean = dict(ref=ref, name=name, kind=kind, folder=folder)
    args, prompt = value.get('args', []), value.get('prompt', '')
    if not isinstance(args, list) or len(args) > 90:
        raise ValueError(f'{where} has too many arguments')
    for arg in args:
        _text(arg, f'{where}’s arguments', 10000, lines=True)
        if (found := secret_in(arg, True)):
            raise ValueError(f'{where}’s arguments look like they hold {found}')
        if arg.startswith(PORTABLE_PROMPT):
            raise ValueError(f'{where}’s arguments hold a conversation hand-off')
    _text(prompt, f'{where}’s starting prompt', 8000, empty=True, lines=True)
    if kind == 'shell':
        if args or prompt or any(key in value for key in ('agent', 'command', 'mode', 'readouts')):
            raise ValueError(f'{where} is a shell, so it takes no command, arguments or prompt')
        return clean | dict(args=[], prompt='')
    if kind == 'agent':
        agent = value.get('agent')
        if not isinstance(agent, str) or not PROFILE.match(agent):
            raise ValueError(f'{where} must name its agent account, such as claude')
        clean['agent'] = agent
        if 'command' in value or 'mode' in value:
            clean |= _clean_command(value, where)
        # A template promises a new conversation, so an argument that picks one is refused, as saving takes it out.
        if _without_resume(list(args), harness_of(agent)) != list(args):
            raise ValueError(f'{where}’s arguments pick a conversation to continue; a template starts a new one')
        if value.get('readouts') is not None:
            if value['readouts'] is not True or harness_of(agent) not in ('claude', 'codex'):
                raise ValueError(f'{where}: readouts work with Claude and Codex agents')
            clean['readouts'] = True
    else:
        if 'agent' in value or 'readouts' in value:
            raise ValueError(f'{where} is a custom executable, so it names no agent account')
        clean |= _clean_command(value, where)
    return clean | dict(args=list(args), prompt=prompt)


def clean(value, *, stored=False):
    """A whole template, as stored or as read from a file, checked strictly. Returns the template's
    contents without the file's format marker; raises ValueError naming the first problem."""
    _fields(value, ('format', 'version', 'name', 'layout', 'panes', 'terminals', 'pages'), 'The template')
    if value.get('format') != FORMAT or value.get('version') != VERSION:
        raise ValueError('This is not an Agent Desk desk template file (version 1)')
    try:
        name = desk_name(value.get('name'))
    except ValueError:
        raise ValueError('The template needs a name of 1–40 characters') from None
    _text(name, 'The template’s name', 40)
    if value.get('layout') not in LAYOUTS:
        raise ValueError('The template has an unknown pane layout')
    terminals, pages, panes = value.get('terminals'), value.get('pages', []), value.get('panes')
    if not isinstance(terminals, list) or not isinstance(pages, list) or not isinstance(panes, list):
        raise ValueError('The template must list its terminals, pages and panes')
    if len(terminals) + len(pages) > MOST_TERMINALS_PER_DESK or len(panes) > MOST_TERMINALS_PER_DESK:
        raise ValueError(f'A template holds at most {MOST_TERMINALS_PER_DESK} panes')
    terminals = [clean_terminal(item) for item in terminals]
    kept_pages = []
    for page in pages:
        _fields(page, ('ref', 'name', 'url'), 'A web page')
        if not isinstance(page.get('ref'), str) or not PAGE_REF.match(page['ref']):
            raise ValueError('A web page has an invalid ref')
        url = _text(page.get('url'), f'Web page {page["ref"]}’s address', 4000)
        if urlsplit(url).scheme not in ('http', 'https'):
            raise ValueError('Web pages must use an http or https address')
        # Keep older local templates available. Recheck their URLs before sharing.
        if not stored and (found := page_secret(url)):
            raise ValueError(f'Web page {page["ref"]}’s address looks like it holds {found}')
        kept_pages.append(dict(ref=page['ref'], name=_text(page.get('name', ''), f'Web page {page["ref"]}’s name', 100, empty=True), url=url))
    refs = [t['ref'] for t in terminals] + [p['ref'] for p in kept_pages]
    if len(set(refs)) != len(refs):
        raise ValueError('Two panes in the template share a ref')
    kept_panes, seen = [], set()
    for pane in panes:
        _fields(pane, ('ref', 'rect'), 'A pane')
        if pane.get('ref') not in refs or pane['ref'] in seen:
            raise ValueError('A pane names a terminal or page the template does not have')
        seen.add(pane['ref'])
        kept_panes.append(dict(ref=pane['ref'], **({'rect': _rect(pane['rect'])} if pane.get('rect') is not None else {})))
    return dict(name=name, layout=value['layout'], panes=kept_panes, terminals=terminals, pages=kept_pages)


def file_of(template):
    """The template as an export file: its contents with the format marker, never its local id."""
    return dict(format=FORMAT, version=VERSION, **{k: template[k] for k in ('name', 'layout', 'panes', 'terminals', 'pages')})


def export_file(template, *, prompts=True, pages=True):
    file = file_of(template)
    if not prompts:
        file['terminals'] = [dict(t, prompt='') for t in file['terminals']]
    if not pages and file['pages']:
        refs = {p['ref'] for p in file['pages']}
        file['pages'] = []
        file['panes'] = [dict(ref=p['ref']) for p in file['panes'] if p['ref'] not in refs]
    if not file['terminals'] and not file['pages']:
        raise ValueError('Include at least one terminal or page to export this template')
    return file_of(clean(file))


def summary(template):
    return dict(id=template['id'], name=template['name'], created=template['created'], imported=bool(template.get('imported')),
                terminals=len(template['terminals']), pages=len(template['pages']))


def build(name, records, ids, layout, drop=(), prompts=None):
    """A template from this desk: each listed terminal's restart record and the page's layout. What
    is left out, and why, and each kept terminal's ref by its session id, are returned with it."""
    prompts = prompts if isinstance(prompts, dict) else {}
    terminals, refs, left = [], {}, []
    for identity in ids:
        if identity in drop:
            continue
        if identity not in records:
            left.append(dict(id=identity, reason='Not running under Agent Desk, so it cannot be kept'))
            continue
        entry, reason = capture(records[identity])
        if reason:
            left.append(dict(id=identity, reason=reason))
            continue
        try:
            kept = clean_terminal(dict(ref=f't{len(terminals) + 1}', **entry))
        except ValueError as exc:
            left.append(dict(id=identity, reason=str(exc)))
            continue
        # A prompt typed in the dialog is checked like any other, and refuses the save if it looks secret.
        if kept['kind'] == 'agent' and isinstance(prompts.get(identity), str):
            kept['prompt'] = prompts[identity].strip()
        refs[identity] = kept['ref']
        terminals.append(kept)
    pages, page_refs = [], {}
    for page in layout['pages']:
        if page['id'] in drop:
            continue
        if (found := page_secret(page['url'])):
            left.append(dict(id=page['id'], reason=f'Its address looks like it holds {found}, so it is left out'))
            continue
        page_refs[page['id']] = f'p{len(pages) + 1}'
        pages.append(dict(ref=page_refs[page['id']], name=page['name'], url=page['url']))
    ids_kept = {**refs, **page_refs}
    shown = [pane for pane in layout['panes'] if pane['id'] in ids_kept]
    # Sizes only fit the panes they were made for; with a pane gone, the layout tiles afresh.
    sized = len(shown) == len(layout['panes'])
    panes = [dict(ref=ids_kept[pane['id']], **({'rect': pane['rect']} if sized and pane.get('rect') else {})) for pane in shown]
    template = clean(dict(format=FORMAT, version=VERSION, name=name, layout=layout['layout'], panes=panes, terminals=terminals, pages=pages))
    return template, left, refs


def _runs(terminal, agent=None):
    """A template terminal's command, shell mode and arguments, its prompt passed the way its CLI takes
    one. ``agent`` is an account picked in place of a missing one: it runs under its own name."""
    from agent_desk.worker_sessions import prompt_argv
    args, prompt = list(terminal['args']), terminal['prompt']
    if terminal['kind'] != 'agent':
        return terminal['command'], terminal['mode'], [*args, *([prompt] if prompt else [])]
    chosen = agent or terminal['agent']
    command, mode = _default_launch(chosen)
    if terminal.get('command') and not agent:
        command, mode = terminal['command'], terminal['mode']
    elif terminal.get('mode'):
        mode = terminal['mode']
    return command, mode, prompt_argv(args, chosen, prompt) if prompt else args


def launch_of(terminal, agent=None):
    """The launch payload that starts a template terminal, as the New terminal dialog would build it."""
    from agent_desk.accounts import SINGLE, account
    from agent_desk.standalone_agent import launch_payload
    from agent_desk.tool_registration import with_readouts
    payload = dict(cwd=local_folder(terminal['folder']), name=terminal['name'])
    if terminal['kind'] == 'shell':
        return payload
    chosen = agent or terminal.get('agent')
    if terminal['kind'] == 'agent' and not (account(chosen) or chosen in SINGLE):
        raise ValueError(f'There is no “{chosen}” account here')
    command, mode, tail = _runs(terminal, agent)
    word = command if mode == 'direct' or re.fullmatch(r'[A-Za-z_][A-Za-z0-9_.-]*', command) else shlex.quote(command)
    payload['argv'] = [command, *tail] if mode == 'direct' else [mode, '-lic', word + ' "$@"', 'agent-desk', *tail]
    if terminal['kind'] == 'agent':
        payload['launch_profile'] = chosen if account(chosen) else None
        if terminal.get('readouts'):
            payload['argv'] = with_readouts(payload['argv'])
    return launch_payload(payload)


def shown_command(terminal, agent=None):
    """What a template terminal runs, in one line for the dialog: the command and every argument."""
    if terminal['kind'] == 'shell':
        return 'A login shell'
    command, _, tail = _runs(terminal, agent)
    return shlex.join([command, *tail])


def review(template):
    """What starting a template does with each terminal, for the dialog: the command it runs, and
    whether its account and folder exist here. Nothing is started."""
    from agent_desk.accounts import SINGLE, account, harness_of
    rows = []
    for terminal in template['terminals']:
        agent = terminal.get('agent')
        row = dict(ref=terminal['ref'], name=terminal['name'], kind=terminal['kind'], folder=terminal['folder'],
                   harness=harness_of(agent) if agent else 'shell' if terminal['kind'] == 'shell' else 'custom',
                   agent=agent, command=shown_command(terminal), readouts=bool(terminal.get('readouts')))
        if not Path(local_folder(terminal['folder'])).is_dir():
            row['missing_folder'] = True
        if agent and not (account(agent) or agent in SINGLE):
            row['needs_account'] = True
        rows.append(row)
    return rows


class DeskTemplates:
    """The templates kept in the data folder, newest last."""

    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.Lock()
        self.items = None

    def _load(self):
        if self.items is not None:
            return
        try:
            data = json.loads(self.path.read_text())
        except FileNotFoundError:
            self.items = []
            return
        except (OSError, ValueError) as exc:
            # As with desks: never start over on top of someone's templates.
            aside = self.path.with_name(f'{self.path.name}.unreadable-{int(time.time())}')
            os.replace(self.path, aside)
            print(f'Could not read {self.path} ({exc}); moved it to {aside}', flush=True)
            self.items = []
            return
        items = []
        for item in data.get('templates', []) if isinstance(data, dict) else []:
            try:
                if not TEMPLATE_ID.match(item['id']) or type(item.get('created')) not in (int, float):
                    continue
                items.append(dict(clean(file_of(item), stored=True), id=item['id'], created=item['created'], **({'imported': True} if item.get('imported') else {})))
            except (KeyError, TypeError, ValueError):
                continue
        self.items = items[:MAX_TEMPLATES]

    def _save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp = self.path.with_name(self.path.name + '.tmp')
        fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w') as file:
            file.write(json.dumps(dict(templates=self.items), indent=2) + '\n')
        os.replace(temp, self.path)

    def list(self):
        with self.lock:
            self._load()
            return [summary(t) for t in self.items]

    def get(self, identity):
        with self.lock:
            self._load()
            found = next((t for t in self.items if t['id'] == identity), None)
            if found is None:
                raise ValueError('That template no longer exists')
            return json.loads(json.dumps(found))

    def add(self, template, imported=False):
        """Keep a template. A name already used is refused when saving, and numbered when importing."""
        with self.lock:
            self._load()
            if len(self.items) >= MAX_TEMPLATES:
                raise ValueError(f'{MAX_TEMPLATES} templates is the most Agent Desk keeps. Delete one first.')
            taken = {t['name'].casefold() for t in self.items}
            name = template['name']
            if name.casefold() in taken:
                if not imported:
                    raise ValueError(f'There is already a template called “{name}”')
                name = next(candidate for i in range(2, 1000) if (candidate := f'{name[:36]} {i}').casefold() not in taken)
            item = dict(template, name=name, id='tpl-' + secrets.token_hex(4), created=time.time(), **({'imported': True} if imported else {}))
            self.items.append(item)
            self._save()
            return summary(item)

    def delete(self, identity):
        with self.lock:
            self._load()
            if not any(t['id'] == identity for t in self.items):
                raise ValueError('That template no longer exists')
            self.items = [t for t in self.items if t['id'] != identity]
            self._save()
            return [summary(t) for t in self.items]


def read_file(value):
    """An imported file's JSON, already parsed by the page, checked for size before anything else."""
    if len(json.dumps(value)) > FILE_LIMIT:
        raise ValueError('That template file is too large')
    return clean(value)
