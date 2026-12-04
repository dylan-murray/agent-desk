"""Deliver a code review submission to the Agent Desk pane it was opened from.

Code review runs this as its host bridge: the submission arrives as JSON on stdin and the reply
on stdout acknowledges that exact submission and session. The desk sends it through the same
route as annotations, so a busy agent gets it queued rather than typed over. A queued submission is
followed with {"type": "status"} events, answered with what the desk did with it since.
Usage: review_bridge.py DESK_URL
"""
import json
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agent_desk.desk_tokens import read_terminal_token  # noqa: E402
from agent_desk.local_transport import urlopen  # noqa: E402


def _post(desk, route, payload):
    request = Request(desk.rstrip('/') + route, data=json.dumps(payload).encode(),
                      headers={'Content-Type': 'application/json', 'X-Agent-Desk-Terminal': read_terminal_token(desk)})
    # The desk's own transport: a browser desk's port or the desktop app's socket.
    with urlopen(request, timeout=10) as response:
        return json.load(response)


def status(desk, event):
    submission, session = event.get('submission_id'), event.get('destination', {}).get('session_id')
    if not isinstance(submission, str) or not isinstance(session, str):
        raise ValueError('The review asked about an incomplete submission')
    rows = _post(desk, '/api/coordinators/feedback-status', {'request_id': submission}).get('submissions', [])
    row = next((r for r in rows if r.get('request') == submission and r.get('target') == session), None)
    return {'submission_id': submission, 'session_id': session, 'state': row['state'] if row else 'unknown',
            'detail': (row.get('detail') or '') if row else ''}


def deliver(desk, event):
    if event.get('type') == 'status':
        return status(desk, event)
    submission, session = event.get('submission_id'), event.get('destination', {}).get('session_id')
    message = event.get('message')
    if not isinstance(submission, str) or not isinstance(session, str) or not isinstance(message, str) or not message.strip():
        raise ValueError('The review sent an incomplete submission')
    payload = {'request_id': submission, 'target_id': session, 'prompt': message,
               'notes': [{'id': submission, 'note': message}]}
    result = _post(desk, '/api/coordinators/submit-feedback', payload)
    if result.get('target_id') != session or not (result.get('sent') or result.get('queued')):
        raise ValueError('Agent Desk did not confirm the pane')
    return {'accepted': True, 'submission_id': submission, 'session_id': session, 'queued': bool(result.get('queued'))}


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__.strip().splitlines()[-1])
    try:
        print(json.dumps(deliver(sys.argv[1], json.load(sys.stdin))))
    except HTTPError as error:
        try:
            reason = json.load(error).get('error')
        except ValueError:
            reason = None
        sys.exit(f'Agent Desk refused the review: {reason or error.code}')
    except (URLError, OSError, ValueError) as error:
        sys.exit(f'Could not reach Agent Desk: {error}')
