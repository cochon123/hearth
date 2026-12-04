/**
 * No test runs the developer's own Grok Build: finding it now asks it whether it is signed in (`grok models`, which may renew the sign-in and takes seconds), and it is looked for in the home folder
 * (`~/.local/bin`, `~/.grok/bin`) whatever PATH a test gives. A test that wants one sets `HEARTH_GROK_BIN` to its own fake.
 */
process.env.HEARTH_GROK_BIN ??= "/nonexistent/hearth-test/grok";
