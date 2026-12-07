# UI Strats dropdown compatibility

Open **UI Strats → Dropdowns** to try the same five controls. Every control
starts at **Email**. The Playwright check tries to select **Phone** using each
of the three strategies, then resets the control before the next attempt.

![The five dropdown fixtures with the Multi-input menu open](dropdowns-menu.png)

- **Type to select** accepts keyboard typing. Arrow-key navigation and pointer selection fail.
- **Arrow keys** accepts Home, Arrow Down, and Enter. Typing and pointer selection fail.
- **Multi-input** accepts typing, arrow keys, and pointer selection on the same control.
- **Pointer menu** accepts a click on the visible option. Both keyboard strategies fail.
- **Disabled** rejects all three. The pointer strategy reports that it found no visible option in the menu region.

The [Playwright check](../../core/tests/ui-strats.spec.ts) verifies all 15
combinations from the canvas. Six select Phone. The other nine fail and leave
Email selected. It also verifies that the multi-input control still works when
the window moves and the test reuses its original template.
