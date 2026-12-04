If you were asked to install or run Hearth for someone rather than to work on it, follow [SETUP.md](SETUP.md).

The studio is a Vite single-page app (React 19, Tailwind 4), not a Next.js app: `index.html` and `src/entry/main.tsx` are its entry, `vite.config.mts` its build. Its small server side (attachments, local AI bootstrap, deliverables relay) is plain Node in `src/studio-server/`, served by `pnpm dev` (Vite), `pnpm start` and the desktop app. `site/` (the landing page) is the only Next.js app left and has its own install.

This is Hearth.AI
it is a new way to do architectural design.
AI can do architecture with all existing tools, this is just to have a good interface for human to interact and to iterate
it is goal is to fell as light as possible.
it is for enthusiast before being for professional
being AI first almost everything is done here so AI can easily interact with everything.
but the final product is meant for the user so we also design to give a great ux for the human to see the creation and interact with the AI.
it is a desktop app but i can also be used in the browser and the two interface should look as close as possible
making something more complex doen't mean making it coplex for the user, it means that the implementation of the thing we have rigth now doesn't vary enough depending on the context. usually it means it is just one or two template that we use to wrap everything.

The studio is AI-first through Codex `app-server` and Hearth's own house tools — not JSON proposals. Browser and desktop share one chat shell. Never put coding words in user-facing copy (no "diff", "terminal", "worktree", "repo", "file", "command", "tool call"). `src/core` stays React-free.

we are taking a lot of inspiration and code from T3 Code (github.com/pingdotgg/t3code, MIT, see `licenses/T3-Code.txt`). When you need T3 Code functionality or reference, read a local clone beside this one (`../t3code`) if there is one, rather than fetching or browsing GitHub (rate limits).

This project is meant to be the "vibecoding" of architecture.
and for that to be good we have to deliver the website,
not the codebase and that is a MASSIVE difference.

If after a house has been made in hearth an architect can come
and explain why it is not ready for construction, it is a failure.
we want anybody with no experience to build what he has in mind
and the AI take care of the functional requirement.
The app should have solid "default" but the agent should have as much flexibility as possible to change them afterward
## Who Simple mode is for

The desktop app stays, for professionals. The way to market is through companies (builders, developers, architecture firms): each gets its own browser version of Hearth with its name and logo instead of ours, and its floor plans already loaded. Their clients open it to look at a house the company proposes, make small changes, and send the result to the company. It is not a design-from-scratch tool for them.

So Simple mode is the product a stranger meets. Design it for someone who has never used a 3D tool, has no account with an AI provider, and only wants to see the house, walk through it, and ask for a change in plain words:
- Nothing technical on screen: no AI model or effort choices, no engineering or approval chores, no layers, snapping, or drawing tools. Those live in Architect.
- Looking comes first. Plan, 3D, and the walkthrough must work with a mouse, a trackpad, a finger, or the keyboard alone.
- Every control explains itself in its label. If something needs a tooltip to make sense, it doesn't belong in Simple.
- Architect mode is the company's own working tool. It can be as dense as the work needs.
