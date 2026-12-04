Transcripts of what the person's own `claude` program writes (`--output-format stream-json`), for replaying through `ClaudeAdapter`.

- `hello.recorded.jsonl`: **recorded** from the installed program (2.1.329, signed in) on one tiny turn, then reduced to the fields Hearth reads and scrubbed: session and message ids replaced, the working folder replaced, usage, cost, account and plugin details dropped. Nothing in it names an account, an email or a path on a machine.
- `toolturn.handwritten.jsonl`: **hand-written**, from the shapes in the recording and the ones the stream parser's own tests use: thinking, text, a tool use of a house tool, its result, more text. It was not recorded (a recorded tool turn needs the program connected to a running Hearth).
