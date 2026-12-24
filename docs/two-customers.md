# Which customer did we save?

Maya moved from Boston to Denver. Leo still lives in Austin. We ran the same test four times. **All four runs showed this exact screen. Only one saved the right data.**

![The canvas shows Leo in Austin and Maya in Denver, with a green Saved button on Maya’s card.](customer-media/accounts-saved.png)

## After reloading

Compare the screenshots from the four runs. Look at **both** cities. The last case would pass if we only checked Maya.

<div class="outcomes">

<details open>
<summary>Correct</summary>

**Pass.** Maya’s new city survived the reload. Leo’s stayed the same.

![After a correct save, Leo is in Austin and Maya is in Denver.](customer-media/accounts-reloaded.png)

</details>

<details>
<summary>Discarded</summary>

**Fail.** The app showed Saved but Maya’s city reverted to Boston.

![After the discarded save, Leo is in Austin and Maya is back in Boston.](customer-media/accounts-discard.png)

</details>

<details>
<summary>Wrong customer</summary>

**Fail.** The app wrote Denver to Leo’s record. Maya is still in Boston.

![After a misdirected save, Leo is in Denver and Maya is in Boston.](customer-media/accounts-wrong.png)

</details>

<details>
<summary>Both changed</summary>

**Fail.** Maya’s new city is correct, but Leo’s city changed to Denver too.

![After a double write, both records show Denver.](customer-media/accounts-both.png)

</details>

</div>

The demo stores the two records in browser session storage. Reloading discards the form’s draft and reads the records again. The test sees only the canvas. This proves the change survived a reload in this tab. For a server-backed app, reopen the record in a fresh session to check what the server kept.

## Choose the right Save button

Before the edit, both buttons look identical. We captured the two **name headings** as templates. The test uses their current positions to narrow the search.

![Leo and Maya have identical Save changes buttons. Maya’s city starts as Boston.](../packages/demo-tests/customer-walkthrough/screens/accounts/blank.png)

Both buttons are below Leo’s name. If we ask for exactly one, Smart Vision refuses the lookup before a click can happen.

```js
const both = accounts.below('leo');
await expect(both.getByText('Save changes', { strict: true })).rejects.toThrow(
  /Ambiguous text Save changes .*2 matches/,
);
```

Maya’s card is last in this example. After editing the city, restrict the search to the area below her name.

```js
const maya = accounts.below('maya');
const save = await maya.getByText('Save changes', { strict: true });
await save.click();
```

**What strict means here.** It checks how many matches OCR recognized. It cannot count words OCR missed. On these two cards, both native OCR layouts missed the Save labels. Strict string lookup recovered both on a second image of the same frame at twice the resolution. The heading still matters because only one of those buttons belongs to Maya. See [strict text lookup](../packages/core/README.md#require-a-single-ocr-target) for the limits.

**What if you saved the button as a template?** On the original customer form, `await crm.element('save').click()` automatically stops if it sees two equally plausible buttons and shows both crops in the Playwright report by default. That [placement check](../packages/core/README.md#require-a-single-template-placement) can catch a duplicate. The heading above tells us which customer we want.

## Check both records

The [Playwright test](../packages/demo-tests/customer-walkthrough/accounts.spec.mjs) checks both starting values, edits Maya’s city, clicks Save and waits for Saved. Then it reloads and finds each city again. The pattern allows any single-word city in this fixture so the failure shows the actual value.

```js
const city = (card) => card.getByText(/^City: \w+$/, { strict: true });

async function readCities(accounts) {
  const maya = accounts.below('maya');
  const leo = accounts.below('leo').above('maya');
  return {
    maya: (await city(maya)).text(),
    leo: (await city(leo)).text(),
  };
}

await page.reload();
expect(await readCities(accounts)).toEqual({
  maya: 'City: Denver',
  leo: 'City: Austin',
});
```

This layout assumes Leo comes first. On a sortable list, identify the intended record by a stable, visible identifier and check its neighbors before acting.

## Run the checks

Follow the [customer walkthrough setup](customer-walkthrough.md#run-it-locally). From `packages/demo-tests`, run the two-customer example.

```sh
pnpm exec playwright test -c customer-walkthrough accounts.spec.mjs
```

Expect five passes. Three are negative controls that verify the exact bad values each simulated defect produces. To see the normal test fail, run one of these commands in a POSIX shell.

```sh
SAVE_FAULT=discard pnpm exec playwright test -c customer-walkthrough -g 'only Maya'
SAVE_FAULT=wrong pnpm exec playwright test -c customer-walkthrough -g 'only Maya'
SAVE_FAULT=both pnpm exec playwright test -c customer-walkthrough -g 'only Maya'
```

Each run should reach the final comparison. An earlier failure, such as a missing label, does not prove that the test caught a bad save. These images were captured in Chromium on macOS. Other fonts may affect recognition.
