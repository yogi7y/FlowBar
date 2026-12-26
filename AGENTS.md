# FlowBar development

Always use FlowBar as the product name, even if a request spells it differently.

Start from main and work on a separate branch. Push the branch and open a pull request. Only the repository owner merges.

Keep browser-specific behavior here. Use the pinned Luma components and discuss proposed shared changes with the owner before editing Luma. Keep the production manifest free of test permissions.

Run pnpm check, pnpm test, pnpm e2e and pnpm zip before handoff. See README.md for setup and the limits of headless shortcut testing. Check both supported themes, focus restoration, rapid switching and restricted pages for changes affecting the palette.
