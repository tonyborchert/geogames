# Notes for every build agent
- Read `docs/PLAN.md` and `shared/types.ts` first. Others are building the other modules right now in this same folder: touch only files you own, do not run git, do not install packages (report what is missing).
- Parts you depend on may not exist yet. Code against the contracts and use small fixtures of your own; when the real module appears, test against it.
- TypeScript strict, `npx tsc --noEmit` clean for your files. React 19, Vite 8, MapLibre GL 6 (read its .d.ts, do not rely on memory).
- Keep code compact and readable. Comments only where the reason is not obvious.
- Keep commands quick: run independent slow steps side by side in one call, give scripts a limit of about a minute, cache downloads in `.cache/`. Do not drop or weaken checks to save time.
- Stop only processes you started. Use your own port if you need one: data 5201, engine 5202, server 5203, globe 5204, shell 5205.
- Finish with a short report: what works and how you verified it, what does not, and contract problems. Do not claim anything you did not run.
