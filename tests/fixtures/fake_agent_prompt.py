"""A stand-in coding agent for browser checks: an empty Claude-style prompt that saves each pasted task.

    fake_agent_prompt.py RECEIVED_FILE [BUSY_FILE]

Agent Desk only types a task into a prompt it recognizes as empty, so this draws one
(bracketed paste and focus reporting on, as Claude has them, the cursor after "❯ "), then appends every pasted task to
RECEIVED_FILE as a JSON line and draws the prompt again. With BUSY_FILE, it is mid-turn,
with no prompt, until that file is removed.
"""
import json
import os
import sys
import time
import tty

PROMPT = '\r\n❯ '


def main():
    received = sys.argv[1]
    tty.setraw(0)
    if len(sys.argv) > 2:
        os.write(1, '\r\n✻ Working…'.encode())
        while os.path.exists(sys.argv[2]):
            time.sleep(0.2)
    os.write(1, ('\x1b[?1004h\x1b[?2004h' + PROMPT).encode())
    pending = b''
    while chunk := os.read(0, 65536):
        pending += chunk
        while b'\x1b[201~\r' in pending:
            pasted, pending = pending.split(b'\x1b[201~\r', 1)
            text = pasted.split(b'\x1b[200~', 1)[-1].decode(errors='replace')
            with open(received, 'a') as handle:
                handle.write(json.dumps({'task': text}) + '\n')
            os.write(1, ('\r\nGot it.' + PROMPT).encode())


if __name__ == '__main__':
    main()
