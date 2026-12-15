"""Safe, transient GitHub lookup feedback shared by terminals and Review."""
import os


def lookup_problem(code=None, stderr=''):
    """Never send CLI output, remote URLs or credential values to the UI."""
    message = stderr.lower()
    if code == 0 or any(s in message for s in ('no pull requests found', 'known github host', 'no git remotes',
                                              'not on any branch', 'detached head')):
        return None
    if code is None:
        return dict(kind='missing', title='GitHub CLI unavailable',
                    detail='Install the GitHub CLI and make sure gh is on the PATH used by Agent Desk.')
    if 'rate limit' in message or 'http 429' in message:
        return dict(kind='limit', title='GitHub rate limit reached', detail='Wait for the limit to reset, then retry.')
    if code == 4 or any(s in message for s in ('http 401', 'bad credentials', 'gh auth login', 'not logged in', 'authentication failed')):
        detail = 'Check your GitHub login with gh auth status.'
        token = next((name for name in ('GH_TOKEN', 'GITHUB_TOKEN') if os.environ.get(name)), None)
        if token:
            detail += f' {token} may override your saved login. Check that variable in the environment that starts Agent Desk, then restart the app if you change it.'
        return dict(kind='auth', title='GitHub authentication required', detail=detail)
    if 'http 403' in message or 'could not resolve to a repository' in message:
        return dict(kind='access', title='GitHub repository unavailable', detail='Check the remote and your access to this repository.')
    return dict(kind='unavailable', title='GitHub temporarily unavailable',
                detail='Could not check pull requests. Check your connection and retry.')
