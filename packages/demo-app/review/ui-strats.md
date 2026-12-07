# UI Strats · Dropdowns

Open **UI Strats → Dropdowns** on the canvas desktop. All controls start at
**Email**. Use the different interactions to change the selected value, then
use **Reset** to return to Email.

![Before selection: all four dropdowns show Email](dropdowns-before.png)

![After selection: the three enabled dropdowns show Phone and the disabled dropdown still shows Email](dropdowns-after.png)

- **Type to select** uses the existing keyboard recipe. **Pointer menu** uses the existing visual-menu recipe.
- **Arrow keys** uses a new recipe for controls whose Home key highlights the first option and whose ArrowDown key visits the configured options in order. Supply the order of reachable options.
- **Disabled** keeps Email. Attempting to select Mail fails with the actual value, Email.

```ts
await dropdowns.element('arrowKeys').selectOption('Mail', {
  strategy: Strategies.SelectOption.arrowKeys(['Email', 'Phone', 'Mail']),
});
```

The [Playwright check](../../core/tests/ui-strats.spec.ts) verifies selected
values from the canvas. It also checks that typing cannot select on the
arrow-only control, that reset works, and that the original templates still
work after reopening the window at a different position.
