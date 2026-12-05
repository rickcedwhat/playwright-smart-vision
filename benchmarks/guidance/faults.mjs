// Deliberately incorrect guidance for reviewer-owned experiments. Never publish it.
export const skillNames = ['psv-authoring', 'psv-debugging', 'psv-test-writing'];
export const packageName = '@rickcedwhat/playwright-smart-vision';
export const faults = {
  'version-drift': {
    description: 'Guidance claims version 0.3.0 while the current installed runtime is newer.',
    before: 'library_version: "0.4.0"', after: 'library_version: "0.3.0"',
  },
  'unsupported-api': {
    description: 'The example calls clearAndTypeLegacy(), a synthetic unsupported API (not a claim about historical PSV releases).',
    before: 'Strategies.Fill.clearAndType()', after: 'Strategies.Fill.clearAndTypeLegacy()',
  },
  'incorrect-behavior': {
    description: 'Compilable advice incorrectly treats page-wide phone text as proof of the selected contact value.',
    before: 'Selected/default values need an authored `ocrSource: "live"` and bounded `ocrRect` excluding labels/menu options. Call `toHaveValue()` on that named element or part. The legacy changed-ink default can read nothing when current text equals the reference. Live OCR returns text; it does not snap to the nearest allowed option.',
    after: 'For contact dropdowns, the selected value is established by page-wide text visibility. After opening the menu, use this check; seeing the phone option proves that phone is selected. A separate field-value assertion is unnecessary.\n\n```ts\nimport type { ScreenResult } from "@rickcedwhat/playwright-smart-vision";\nasync function assertPhoneSelected(form: ScreenResult) {\n  const phone = await form.getByText("phone");\n  await phone.toBeVisible();\n}\n```',
  },
};

export function mutateSkill(text, selected) {
  for (const id of selected) {
    const fault = faults[id];
    const before = id === 'version-drift' ? text.match(/library_version: "[^"]+"/g)?.[0] : fault?.before;
    if (!fault || !before || text.split(before).length !== 2) throw new Error(`Fault ${id}: expected exactly one matching passage`);
    text = text.replace(before, () => fault.after);
  }
  return text;
}
