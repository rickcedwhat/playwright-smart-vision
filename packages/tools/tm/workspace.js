/* UI adapter over the existing authoring engine. No mock data or embedded agent workflow. */
let libraryNames = [];
let libraryRefreshGeneration = 0;
let latestLibraryRefresh;
let workspaceDefaultsOpen = false;
window.workspaceDefaultsOpen = false;
let workspaceSelection = '';
let workspaceDirty = false;
let workspaceRevision = 0;
let probeGeneration = 0;
let selectionScreen = '';
const selectedElements = new Set();
const $ = id => document.getElementById(id);

// Put the existing actions in the open; keep their original handlers and shortcuts.
for (const [id, label] of [['detect', 'Detect boxes'], ['copyPrompt', 'Copy agent prompt'], ['copyRevise', 'Copy revision'], ['reloadScreen', 'Reload']]) {
  const button = $(id); button.textContent = label; $('toolbarAuthor').append(button);
}
for (const button of document.querySelectorAll('.view-menu-opt')) {
  button.classList.remove('dd-item');
  button.setAttribute('aria-pressed', 'false');
  button.dataset.view === 'source' && (button.lastChild.textContent = 'Screenshot');
  $('viewButtons').append(button);
}
$('mtView').hidden = true;
$('mtEdit').querySelector('.mt-btn').textContent = 'Tools';
$('popSaveOpts').textContent = 'Save changes';
$('textSettings').after($('popSaveOpts'));
$('popType').addEventListener('change', syncInspectorProperties);
$('popRead').addEventListener('change', syncInspectorProperties);
$('popOcrSource').addEventListener('change', syncInspectorProperties);
$('welcomeCapture').onclick = $('captureScreen').onclick = () => $('captureDialog').showModal();
$('showDefaults').onclick = () => {
  if (workspaceDirty && !confirm('Discard unsaved element edits to open project settings?')) return;
  workspaceDefaultsOpen = !workspaceDefaultsOpen;
  window.workspaceDefaultsOpen = workspaceDefaultsOpen;
  if (workspaceDefaultsOpen) { pinnedKey = ''; hidePop(); }
  syncWorkspace();
};

function hasUnsavedEdits() { return workspaceDirty; }
function canLeaveSelection() { return !workspaceDirty || confirm('Discard unsaved element edits?'); }
function setWorkspaceDirty(value) { $('moveLibraryElement').disabled = value || Boolean(selectedPartName); workspaceRevision++; workspaceDirty = value; $('editState').textContent = value ? 'Unsaved' : ''; $('popSaveOpts').disabled = !value; syncElementSelectionActions(); }
window.addEventListener('beforeunload', event => { if (workspaceDirty) { event.preventDefault(); event.returnValue = ''; } });
for (const field of ['popType','popRead','popOcrSource','popCharset','popCharsetOnly','popCharsetExclude','popOverflow']) {
  $(field).addEventListener('input', () => setWorkspaceDirty(true));
}
$('popSwaps').addEventListener('input', () => setWorkspaceDirty(true));
$('popSwaps').addEventListener('click', event => { if (event.target.closest('button')) setWorkspaceDirty(true); });
$('popAddSwap').addEventListener('click', () => setWorkspaceDirty(true));
$('elementNameInput').addEventListener('input', () => { workspaceRevision++; $('renameElement').disabled = $('elementNameInput').value === popEl.dataset.element; });

function syncInspectorProperties() {
  const type = $('popType').value;
  const descriptions = {
    field: 'Read or fill a value. The red dot marks where typing starts.',
    dropdown: 'Select a value using the control’s click point.',
    checkbox: 'Use appearance states to distinguish checked and unchecked.',
    radio: 'Use appearance states to distinguish selected and unselected.',
    toggle: 'Use appearance states to distinguish on and off.',
    button: 'Click at the red dot. Add appearance states if the button changes.',
    tab: 'Use appearance states to distinguish active and inactive tabs.',
    label: 'Read text from the saved region.',
    message: 'Read message text from the saved region.',
    icon: 'Locate this image and click at the red dot.',
    link: 'Locate the link and click at the red dot.',
    other: 'Locate this template using its saved image and click point.'
  };
  $('controlHelp').textContent = descriptions[type] || '';
  const parentRead = selectedPartName ? catalogElement(pinnedKey)?.read : null;
  const clipboard = ($('popRead').value || parentRead || projectDefaults.read || 'ocr') === 'clipboard';
  $('ocrSourceLabel').hidden = clipboard;
  const parentSource = selectedPartName ? catalogElement(pinnedKey)?.ocrSource : null;
  $('popOcrSource').options[0].textContent = 'default (' + (parentSource === 'live' ? 'current value' : 'changed ink') + ')';
  const source = $('popOcrSource').value || parentSource || 'changes';
  const element = catalogElement(pinnedKey);
  const selectedPart = selectedPartName ? element?.parts?.find(p => p.name === selectedPartName) : null;
  const hasRegion = !!selectedPart || !!element?.ocrRect;
  $('ocrSourcePreview').hidden = clipboard || source !== 'live' || !hasRegion;
  if (!clipboard && source === 'live' && hasRegion && element) drawSourceRect($('ocrValueCanvas'), clickTargetRect(element, selectedPartName), 280, []);
  $('readHelp').textContent = clipboard
    ? 'Reads through the clipboard. The test page needs clipboard permissions; OCR settings are not used.'
    : source === 'live' && !hasRegion && element?.parts?.length ? 'Reads configured parts. Select a part to preview its value region.' : source === 'live' && !hasRegion ? 'Current value reading needs an explicit value region. Add ocrRect or select an authored part; the template is only an anchor.' : source === 'live' ? 'Reads all text inside the current value region, including unchanged defaults. Exclude labels, arrows and borders; use a stable template anchor. Choices are not guessed.' : 'Reads changed ink against the reference screenshot. Use Current value region for selected dropdown values.';
  $('ocrCorrections').hidden = clipboard;
}

function refreshLibrary() {
  latestLibraryRefresh = loadLibrary();
  return latestLibraryRefresh;
}

async function loadLibrary() {
  const generation = ++libraryRefreshGeneration;
  const status = $('libraryError');
  try {
    const data = await api('/api/ls?path=screens');
    if (generation !== libraryRefreshGeneration) return false;
    libraryNames = (data.local?.dirs || []).sort();
    syncWorkspace();
    status.textContent = '';
    status.hidden = true;
    return true;
  } catch (error) {
    if (generation !== libraryRefreshGeneration) return false;
    status.textContent = 'Library refresh failed: ' + error.message;
    status.hidden = false;
    return false;
  }
}
function syncElementSelectionActions() {
  $('elementSelectionActions').hidden = !selectedElements.size || Boolean(selectedFile) || !screenStateValid;
  $('moveSelectedElements').textContent = 'Move selected (' + selectedElements.size + ')…';
  $('moveSelectedElements').hidden = libraryNames.length < 2;
  $('moveSelectedElements').disabled = workspaceDirty || [...selectedElements].some(name =>
    !state.firstPass?.elements?.some(el => el.name === name && !el.section));
  $('noteElements').textContent = 'Add note (' + selectedElements.size + ')…';
  $('noteElements').disabled = workspaceDirty || !state.indexSha256;
}

function syncWorkspace() {
  if (!$('screenList')) return;
  const filter = $('librarySearch').value.toLowerCase().trim();
  $('screenList').innerHTML = libraryNames.filter(name => name.toLowerCase().includes(filter)).map(name =>
    `<button class="library-row${name === selectedScreen ? ' selected' : ''}" data-screen="${esc(name)}"><span class="tree-icon">▸</span><span>${esc(name)}</span></button>`).join('') || '<p class="muted" style="padding:0 12px;font-size:12px">' + (libraryNames.length ? 'No matching screens.' : 'No screens yet.') + '</p>';
  const elements = state.elements || [];
  $('elementListLabel').textContent = state.name ? `Elements · ${elements.length}` : 'Elements';
  $('elementListLabel').hidden = !state.name;
  if (selectionScreen !== state.name) {
    selectionScreen = state.name;
    selectedElements.clear();
  }
  const selectable = new Set(elements.filter(el => !state.generated && (el.filename || el.variants)).map(el => el.name));
  if (screenStateValid) {
    for (const name of selectedElements) {
      if (!selectable.has(name)) selectedElements.delete(name);
    }
  }
  $('elementList').innerHTML = elements.filter(el => el.name.toLowerCase().includes(filter)).map(el => {
    const checkbox = selectable.has(el.name) && !selectedFile
      ? `<input type="checkbox" class="element-move-check" aria-label="Select ${esc(el.name)} for feedback or move" data-move-element="${esc(el.name)}"${selectedElements.has(el.name) ? ' checked' : ''}>`
      : '';
    const row = `<button class="library-row${pinnedKey === 'crop:' + el.name ? ' selected' : ''}" aria-current="${pinnedKey === 'crop:' + el.name ? 'true' : 'false'}" data-element="${esc(el.name)}"><span>${esc(el.name)}</span><small>${esc(el.capture === state.capture || displayCaptureRect(el) ? el.type || '' : el.capture ? 'Absent in this capture' : 'Default capture')}</small></button>`;
    return checkbox ? '<div class="selectable-element">' + checkbox + row + '</div>' : row;
  }).join('');
  syncElementSelectionActions();
  $('detect').textContent = 'Detect boxes';
  const count = state.review?.suggestions.length || 0;
  $('reviewSuggestions').hidden = !state.review || Boolean(selectedFile) || !screenStateValid ||
    (!count && !unassignedBoxes(state).length);
  $('reviewSuggestions').textContent = count ? 'Review suggestions (' + count + ')' : 'Name boxes';
  const empty = !selectedScreen && !selectedFile;
  $('welcome').hidden = !empty;
  $('stage').hidden = empty;
  $('workspaceHeading').hidden = empty;
  $('screenTitle').textContent = selectedFile ? selectedFile.split('/').pop() : state.name || 'Screen library';
  $('screenMeta').textContent = selectedFile || `${elements.length} elements · ${state.boxes.length} detected boxes · saved screenshot`;
  const generated = Boolean(state.generated && !selectedFile);
  $('manageAppearances').hidden = !generated;
  if (generated) $('screenMeta').textContent = 'Generated screen · Edit settings in screen.mts';
  $('elementListLabel').hidden ||= generated;
  if (generated) $('reviewSuggestions').hidden = true;
  const invalidAuthoring = !selectedFile && state.authoringValidation && !state.authoringValidation.valid && state.authoringValidation.errors.length;
  if (invalidAuthoring) $('screenMeta').textContent += ' · Authoring incomplete: ' + state.authoringValidation.errors.join(' ');
  $('screenMeta').classList.toggle('error', Boolean(invalidAuthoring));
  $('overlayLegend').hidden = empty || view !== 'catalog' || Boolean(selectedFile);
  $('viewButtons').hidden = empty || Boolean(selectedFile);
  $('deleteLibraryScreen').hidden = !screenStateValid || !selectedScreen || Boolean(selectedFile);
  $('captureControls').hidden = generated || !screenStateValid || empty || Boolean(selectedFile);
  const captureSelect = $('referenceCapture');
  captureSelect.replaceChildren(new Option('Default', ''));
  for (const capture of state.captures || []) captureSelect.add(new Option(capture, capture));
  captureSelect.value = state.capture || '';
  for (const button of $('viewButtons').children) {
    button.classList.toggle('current', button.dataset.view === view);
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  }
  $('storagePath').textContent = cacheDir || 'Loading library…';
  $('saveScope').textContent = cacheDir ? 'Storage: ' + cacheDir : '';
  $('showDefaults').setAttribute('aria-pressed', String(workspaceDefaultsOpen));
  $('projectDefaults').hidden = !workspaceDefaultsOpen || !popEl.hidden;
  $('selectionHelp').hidden = !popEl.hidden || workspaceDefaultsOpen;
  $('inspectorTitle').textContent = workspaceDefaultsOpen && popEl.hidden ? 'Project settings' : 'Element inspector';
  $('workspaceHint').textContent = !state.name ? 'Capture or select a screen' : view === 'draft' ? 'Draw to add boxes · Erase to remove · Copy agent prompt when ready' : 'Up / Down switches elements · edit options · copy a revision prompt for your agent';
  if (!popEl.hidden) {
    const el = catalogElement(pinnedKey);
    const info = inspectInfo(pinnedKey);
    const selection = `${state.name}:${pinnedKey}:${selectedPartName || ''}`;
    if (workspaceSelection !== selection) {
      workspaceSelection = selection;
      setWorkspaceDirty(false);
      $('textSettings').open = ['field', 'label', 'message', 'dropdown'].includes($('popType').value);
      $('ocrCorrections').open = false;
      probeGeneration++;
      $('probeResult').replaceChildren();
      $('elementNameInput').value = el?.name || '';
    }
    syncInspectorProperties();
    $('moveLibraryElement').hidden = !state.firstPass?.elements?.some(element => element.name === el?.name && !element.section) || libraryNames.length < 2;
    $('moveLibraryElement').disabled = workspaceDirty || Boolean(selectedPartName);
    $('renameElement').disabled = !el || Boolean(selectedPartName) || $('elementNameInput').value === el.name;
    $('elementNameInput').disabled = Boolean(selectedPartName);
    $('targetGeometry').textContent = info ? `${info.rect.width} × ${info.rect.height} px · x ${info.rect.x}, y ${info.rect.y}` : '';
    const states = el?.variants ? Object.entries(el.variants) : el?.filename ? [['default', { filename: el.filename }]] : [];
    $('stateList').innerHTML = states.map(([name, value]) => `<div class="state-row"><img alt="${esc(name)} template" src="${TM_BASE}/file?path=${encodeURIComponent('screens/' + state.name + '/templates/' + value.filename)}"><span>${esc(name)}</span></div>`).join('');
    $('testReference').textContent = `const form = screen('${state.name}');\nform.element('${el?.name || ''}')${selectedPartName ? `.part('${selectedPartName}')` : ''}`;
  } else { workspaceSelection = ''; setWorkspaceDirty(false); }
}
$('librarySearch').addEventListener('input', syncWorkspace);
$('screenList').addEventListener('click', async event => {
  const button = event.target.closest('[data-screen]');
  if (!button || !canLeaveSelection()) return;
  try { workspaceDefaultsOpen = false; window.workspaceDefaultsOpen = false; setWorkspaceDirty(false); await loadScreen(button.dataset.screen); }
  catch (error) { toast(error.message); }
});
async function activateWorkspaceElement(name, focusList = false) {
  const element = state.elements.find(el => el.name === name);
  if (!element) return;
  if (element.capture !== state.capture) {
    const generation = screenLoadGeneration + 1;
    try { await loadScreen(state.name, { capture: element.capture, view: 'catalog' }); }
    catch (error) { if (generation === screenLoadGeneration) toast(error.message); return; }
    if (generation !== screenLoadGeneration || !state.elements.some(el => el.name === name && el.capture === state.capture)) return;
  }
  setWorkspaceDirty(false);
  selectedPartName = null;
  setView('catalog');
  pinnedKey = 'crop:' + name;
  renderPop(); markActive(); syncWorkspace();
  const row = [...$('elementList').querySelectorAll('[data-element]')].find(button => button.dataset.element === name);
  if (row) { row.scrollIntoView({ block: 'nearest' }); if (focusList) row.focus({ preventScroll: true }); }
}
$('elementList').addEventListener('change', event => {
  const checkbox = event.target.closest('[data-move-element]');
  if (!checkbox || !screenStateValid || selectedFile) return;
  if (checkbox.checked) selectedElements.add(checkbox.dataset.moveElement);
  else selectedElements.delete(checkbox.dataset.moveElement);
  syncElementSelectionActions();
});
$('clearSelectedElements').onclick = () => {
  selectedElements.clear();
  for (const checkbox of $('elementList').querySelectorAll('[data-move-element]:checked')) checkbox.checked = false;
  $('elementList').focus();
  syncElementSelectionActions();
};
$('elementList').addEventListener('click', event => {
  const button = event.target.closest('[data-element]');
  if (!button || !canLeaveSelection()) return;
  activateWorkspaceElement(button.dataset.element, true);
});
document.addEventListener('keydown', event => {
  if (!['ArrowUp', 'ArrowDown'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || view !== 'catalog' || selectedFile || identifySession) return;
  const target = event.target;
  if (!(target instanceof Element) || target.closest('input, textarea, select, [contenteditable], dialog, .menu-trigger')) return;
  if (target !== document.body && target !== document.documentElement && !target.closest('#elementList, #main')) return;
  const rows = [...$('elementList').querySelectorAll('[data-element]')];
  if (!rows.length) return;
  event.preventDefault(); event.stopImmediatePropagation();
  const index = rows.findIndex(row => 'crop:' + row.dataset.element === pinnedKey);
  const next = index < 0 ? (event.key === 'ArrowDown' ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
  if (index === next || !canLeaveSelection()) return;
  activateWorkspaceElement(rows[next].dataset.element, true);
}, true);
// Guard image/tree/menu navigation too, so pointer selection cannot silently erase edits.
for (const target of [$('stage'), treeEl, $('viewButtons'), $('reloadScreen'), $('applyScreenChanges'), $('popParts'), $('detect'), $('toolDraw'), $('toolErase'), $('resetOne'), $('resetAll'), $('popIdentifyVariants')]) {
  target.addEventListener('click', event => {
    if (!workspaceDirty) return;
    if (!canLeaveSelection()) { event.preventDefault(); event.stopImmediatePropagation(); }
    else setWorkspaceDirty(false);
  }, true);
}
$('adjustBoxes').onclick = () => { if (canLeaveSelection()) { setWorkspaceDirty(false); activateDetectTool('select'); setStatus('Adjust source boxes in this view. Copy revision, then Reload after your agent updates the definition.'); } };
$('renameElement').onclick = async () => {
  if (!canLeaveSelection()) return;
  const oldName = popEl.dataset.element;
  const screenName = state.name;
  const selection = pinnedKey;
  const part = selectedPartName;
  const revision = workspaceRevision;
  const newName = $('elementNameInput').value.trim();
  try {
    await api('/api/element-definition?name=' + encodeURIComponent(screenName), { method:'PUT', headers:{'content-type':'application/json'}, body:JSON.stringify({ element:oldName, newName }) });
    if (state.name === screenName) {
      // Identity updates must survive newer edits; re-rendering the inspector must not.
      for (const element of [...state.elements, ...(state.firstPass?.elements || [])]) {
        if (element.name === oldName) element.name = newName;
      }
      if (pinnedKey === selection) {
        pinnedKey = 'crop:' + newName;
        popEl.dataset.element = newName;
        if (selectedPartElement === oldName) selectedPartElement = newName;
        if ($('elementNameInput').value === oldName) $('elementNameInput').value = newName;
        if (workspaceRevision === revision && selectedPartName === part) {
          setWorkspaceDirty(false);
          renderPop();
        } else {
          // Prevent syncWorkspace from treating the identity change as a new selection.
          workspaceSelection = `${state.name}:${pinnedKey}:${selectedPartName || ''}`;
        }
      }
      paint(); markActive(); syncWorkspace();
    }
    setStatus(`Renamed ${screenName}.${oldName} to ${newName}. Reload if needed; update test references.`);
  } catch (error) { toast(error.message); }
};

const asDataUrl = file => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Could not read file')); reader.readAsDataURL(file); });
let proposedMove;
let moveSelection;
let pendingDelete;

function libraryAction(action, screen, body) {
  return api('/api/' + action + '?name=' + encodeURIComponent(screen), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
}

function resetMovePreview() {
  proposedMove = undefined;
  $('moveElementPreview').hidden = true;
  $('moveElementStatus').textContent = '';
  $('commitMoveElement').disabled = true;
}

function openElementMove(elements) {
  if (!elements.length || workspaceDirty) return;
  moveSelection = { source: state.name, elements };
  resetMovePreview();
  $('moveElementTitle').textContent = elements.length === 1 ? 'Move ' + elements[0] : 'Move ' + elements.length + ' elements';
  $('commitMoveElement').textContent = elements.length === 1 ? 'Move element' : 'Move ' + elements.length + ' elements';
  $('moveElementDestination').replaceChildren(...libraryNames.filter(name => name !== state.name).map(name => new Option(name, name)));
  $('moveElementDialog').showModal();
}

$('moveLibraryElement').onclick = () => {
  const selected = catalogElement(pinnedKey);
  if (selected) openElementMove([selected.name]);
};
$('moveSelectedElements').onclick = () => openElementMove([...selectedElements]);
$('moveElementDestination').onchange = resetMovePreview;

function renderMoveTarget() {
  const row = proposedMove?.elements.find(element => element.name === $('moveReviewElement').value);
  if (!row) return;
  const { bounds, ocrRect, ocrSource, read } = row;
  const source = moveSelection.source;
  const image = $('moveSourceImage');
  const sourceOutline = $('moveSourceBounds');
  const readOutline = $('moveReadBounds');
  sourceOutline.hidden = true;
  readOutline.hidden = true;
  const placeOutlines = () => {
    if (!image.naturalWidth || !image.naturalHeight) return;
    const place = (outline, rect) => Object.assign(outline.style, {
      left: rect.x / image.naturalWidth * 100 + '%',
      top: rect.y / image.naturalHeight * 100 + '%',
      width: rect.width / image.naturalWidth * 100 + '%',
      height: rect.height / image.naturalHeight * 100 + '%',
    });
    place(sourceOutline, bounds);
    sourceOutline.hidden = false;
    if (ocrRect) {
      place(readOutline, { ...ocrRect, x: bounds.x + ocrRect.x, y: bounds.y + ocrRect.y });
      readOutline.hidden = false;
    }
  };
  const version = '&t=' + encodeURIComponent(proposedMove.token);
  image.onload = placeOutlines;
  image.src = TM_BASE + '/file/blank?name=' + encodeURIComponent(source) + captureQuery(row.sourceCapture || '') + version;
  if (image.complete) placeOutlines();
  $('moveTemplateImage').src = TM_BASE + '/file?path=' + encodeURIComponent('screens/' + source + '/templates/' + row.filename) + version;
  const readRegion = ocrRect ? ' · read region ' + ocrRect.width + ' × ' + ocrRect.height + ' at (' + ocrRect.x + ', ' + ocrRect.y + ')' : '';
  $('moveTemplateDetails').textContent = row.filenames.join(', ') + ' · ' + (read === 'clipboard' ? 'Clipboard' : ocrSource === 'live' ? 'Live OCR' : 'Read settings preserved') + readRegion;
}

$('moveReviewElement').onchange = renderMoveTarget;
$('previewMoveElement').onclick = async () => {
  resetMovePreview();
  const selection = moveSelection;
  const destination = $('moveElementDestination').value;
  const button = $('previewMoveElement');
  button.disabled = true;
  try {
    const move = await libraryAction('move-element', selection.source, { elements: selection.elements, destination });
    if (selection !== moveSelection || !$('moveElementDialog').open || destination !== $('moveElementDestination').value) return;
    proposedMove = { ...move, destination };
    $('moveElementSummary').textContent = 'Save under ' + destination + ' → ' + move.captures.join(', ') + '. The default reference stays as it is. Update any tests that still reference ' + selection.source + '.';
    $('moveReviewPicker').hidden = move.elements.length < 2;
    $('moveReviewElement').replaceChildren(...move.elements.map(el => new Option(el.name, el.name)));
    renderMoveTarget();
    $('moveElementPreview').hidden = false;
    $('commitMoveElement').disabled = false;
  } catch (error) {
    if (selection === moveSelection && $('moveElementDialog').open && destination === $('moveElementDestination').value) $('moveElementStatus').textContent = error.message;
  } finally { button.disabled = false; }
};

function unassignedBoxes(screen) {
  const taken = new Set(screen.review.suggestions.flatMap(s => s.element.boxIds.length === 1 ? s.element.boxIds : []));
  for (const el of screen.firstPass?.elements ?? []) {
    const ids = el.capture === screen.capture ? el.boxIds : el.captureBoxIds?.[screen.capture];
    for (const id of ids ?? []) taken.add(id);
    if (el.capture === screen.capture) {
      for (const part of el.parts ?? []) if (part.boxId != null) taken.add(part.boxId);
    }
  }
  if (!screen.capture) for (const section of screen.firstPass?.sections ?? []) {
    for (const id of section.boxIds) taken.add(id);
  }
  return screen.boxes.filter(b => !taken.has(b.id));
}

// Keep proposed assignments local to this dialog until an explicit Apply.
$('detect').after($('reviewSuggestions'));
$('suggestCancel').onclick = () => $('suggestDialog').close();
$('reviewSuggestions').onclick = async () => {
  if (workspaceDirty || boxWrite) return setStatus('Finish the pending edits first.', true);
  if (!state.review || !screenStateValid || selectedFile) return;
  if (state.refreshBeforeReview) {
    const generation = screenLoadGeneration + 1;
    try { await loadScreen(state.name, { capture: state.capture, keepView: true }); }
    catch (error) { return setStatus(error.message, true); }
    if (generation !== screenLoadGeneration || !screenStateValid || selectedFile || !state.review) return;
  }
  const screen = state;
  const review = screen.review;
  try { await blank.decode(); }
  catch { return setStatus('Reload the screenshot to review suggestions.', true); }
  if (screen !== state || review !== state.review || selectedFile) return;
  const dialog = $('suggestDialog');
  const list = $('suggestRows');
  const apply = $('suggestApply');
  const pass = screen.firstPass ?? { elements: [] };
  const rows = [];
  const selected = () => rows.filter(row => row.check.checked);
  function update() {
    const count = selected().length;
    apply.disabled = !count;
    apply.textContent = count ? 'Apply selected (' + count + ')' : 'Apply selected';
    $('suggestStatus').textContent = count ? '' : !rows.length ? 'Choose a box to preview its crop and assign a name.' : 'Select the controls you need. Unchecked rows are ignored.';
  }
  list.replaceChildren();
  $('suggestContext').textContent = [screen.name, screen.capture, screen.elements.length + ' existing elements'].filter(Boolean).join(' · ');
  $('suggestHeading').textContent = review.suggestions.length ? 'Review suggestions' : 'Name boxes';
  function addRow({ element, reason }) {
    const row = document.createElement('div');
    row.className = 'suggest-row';
    const ids = element.boxIds.join(', ');
    row.innerHTML = '<input type="checkbox"><div><canvas></canvas><small></small></div>' +
      '<label>Name<input type="text" autocomplete="off" spellcheck="false"></label>' +
      '<label>Type<select></select></label><label>Label<select></select></label>';
    const [check, name] = row.querySelectorAll('input');
    const [type, label] = row.querySelectorAll('select');
    check.setAttribute('aria-label', 'Include ' + (element.name || 'box ' + ids));
    check.checked = !element.name;
    name.value = element.name;
    type.replaceChildren(...Array.from($('popType').options, option => new Option(option.value, option.value)));
    type.value = element.type;
    label.add(new Option('No label', ''));
    for (const l of screen.labels) label.add(new Option(l.text + ' · L' + l.id, String(l.id)));
    label.value = String(element.labelIds[0] ?? '');
    const draw = () => {
      const boxes = boxesForIds(element.boxIds);
      const caption = screen.labels.find(l => String(l.id) === label.value);
      const crop = unionRect(caption ? [...boxes, caption] : boxes);
      const canvas = row.querySelector('canvas');
      canvas.setAttribute('aria-label', 'Crop for ' + element.name);
      drawSourceRect(canvas, crop, 300, boxes);
      row.querySelector('small').textContent = 'Box ' + ids + ' · ' +
        (label.value === String(element.labelIds[0] ?? '') ? reason : 'Edited label pairing.');
    };
    label.onchange = draw;
    check.onchange = update;
    rows.push({ check, name, type, label, element });
    list.append(row);
    draw();
    return name;
  }
  for (const suggestion of review.suggestions) addRow(suggestion);
  const extra = $('extraBox');
  extra.replaceChildren(new Option(rows.length ? 'Name another box…' : 'Choose a box…', ''));
  for (const box of unassignedBoxes(screen)) {
    extra.add(new Option('Box ' + box.id + ' · ' + box.width + ' × ' + box.height, String(box.id)));
  }
  extra.hidden = extra.options.length < 2;
  extra.onchange = () => {
    if (!extra.value) return;
    const input = addRow({ element: { name: '', boxIds: [Number(extra.value)], labelIds: [],
      type: 'other', capture: screen.capture }, reason: 'Choose a name and control type.' });
    extra.remove(extra.selectedIndex);
    extra.value = '';
    extra.hidden = extra.options.length < 2;
    input.focus();
    update();
  };
  update();
  apply.onclick = async () => {
    if (screen !== state || review !== state.review || workspaceDirty || boxWrite) {
      $('suggestStatus').textContent = 'Reload the screen before applying.';
      return;
    }
    const additions = selected().map(({ name, type, label, element }) => ({
      ...element, name: name.value.trim(), type: type.value, labelIds: label.value ? [Number(label.value)] : [],
    }));
    if (!additions.length) return;
    const ids = additions.flatMap(el => el.boxIds);
    if (new Set(ids).size !== ids.length) {
      $('suggestStatus').textContent = 'Choose either the group or its individual boxes.';
      return;
    }
    if (additions.some(el => !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(el.name))) {
      $('suggestStatus').textContent = 'Use a name beginning with a letter or underscore, followed by letters, digits or underscores.';
      return;
    }
    lockLibraryDialog('suggestDialog', true);
    list.inert = extra.disabled = true;
    apply.disabled = true;
    try {
      await api('/api/first-pass?name=' + encodeURIComponent(screen.name) + captureQuery(screen.capture), {
        method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': review.version },
        body: JSON.stringify({ ...pass, elements: [...pass.elements, ...additions] }),
      });
      dialog.close();
      if (state === screen) await loadScreen(screen.name, {
        capture: screen.capture, view: 'catalog', status: 'Added ' + additions.map(el => el.name).join(', '),
      });
    } catch (error) {
      if (dialog.open) $('suggestStatus').textContent = error.message;
      else setStatus(error.message, true);
    } finally {
      list.inert = extra.disabled = false;
      lockLibraryDialog('suggestDialog', false);
      apply.disabled = false;
    }
  };
  dialog.showModal();
};

function lockLibraryDialog(id, locked) {
  const dialog = $(id);
  dialog.querySelector('button[value="cancel"]').disabled = locked;
  dialog.oncancel = locked ? event => event.preventDefault() : null;
}

$('commitMoveElement').onclick = async () => {
  if (!proposedMove || !moveSelection) return;
  const { source, elements } = moveSelection;
  const movedLabel = elements.length === 1 ? elements[0] : elements.length + ' elements';
  const { destination, token } = proposedMove;
  resetMovePreview();
  $('previewMoveElement').disabled = true;
  $('moveElementDestination').disabled = true;
  lockLibraryDialog('moveElementDialog', true);
  $('moveElementStatus').textContent = 'Moving ' + movedLabel + '…';
  let result;
  try {
    result = await libraryAction('move-element', source, { elements, destination, token });
    selectedElements.clear();
    await renderTree();
    const first = result.elements[0];
    await loadScreen(destination, { capture: first.capture, view: 'catalog' });
    await activateWorkspaceElement(first.name);
    $('moveElementDialog').close();
    if (result.backupWarning) toast(result.backupWarning);
    if (result.sourceEmpty) {
      await previewDeletion(source);
    } else setStatus('Moved ' + movedLabel + ' to ' + destination + '.');
  } catch (error) {
    if (result) {
      $('moveElementDialog').close();
      toast('Moved ' + movedLabel + ' to ' + destination + '. Reload the Library to refresh the view.');
      if (result.backupWarning) toast(result.backupWarning);
    } else $('moveElementStatus').textContent = error.message;
  }
  finally { $('previewMoveElement').disabled = false; $('moveElementDestination').disabled = false; lockLibraryDialog('moveElementDialog', false); }
};

async function previewDeletion(name) {
  pendingDelete = { name };
  const deletion = pendingDelete;
  $('deleteScreenTitle').textContent = 'Delete ' + name + '?';
  $('deleteScreenFiles').replaceChildren();
  $('deleteScreenStatus').textContent = 'Loading files…';
  $('commitDeleteScreen').disabled = true;
  $('deleteScreenDialog').showModal();
  try {
    const preview = await libraryAction('delete-screen', name, {});
    if (pendingDelete !== deletion || !$('deleteScreenDialog').open) return;
    deletion.token = preview.token;
    for (const file of preview.files) {
      const row = document.createElement('li');
      row.textContent = file;
      $('deleteScreenFiles').append(row);
    }
    $('deleteScreenStatus').textContent = '';
    $('commitDeleteScreen').disabled = false;
  } catch (error) { $('deleteScreenStatus').textContent = error.message; }
}

$('deleteLibraryScreen').onclick = () => {
  if (canLeaveSelection()) previewDeletion(state.name);
};
$('commitDeleteScreen').onclick = async () => {
  const { name, token } = pendingDelete || {};
  if (!token) return;
  $('commitDeleteScreen').disabled = true;
  lockLibraryDialog('deleteScreenDialog', true);
  $('deleteScreenStatus').textContent = 'Archiving ' + name + '…';
  try {
    const result = await libraryAction('delete-screen', name, { token });
    await renderTree();
    if (selectedScreen === name) {
      const next = libraryNames[0];
      if (next) await loadScreen(next);
      else {
        selectedScreen = '';
        selectedFile = '';
        treeCursorPath = '';
        pinnedKey = '';
        hoverKey = '';
        screenStateValid = false;
        state = { name: '', elements: [], sections: [], boxes: [], labels: [], names: {}, firstPass: null };
        setView('source');
        renderImage();
        syncWorkspace();
      }
    }
    $('deleteScreenDialog').close();
    setStatus('Archived ' + name + ' in ' + result.archive);
    toast('Archived ' + name + ' in ' + result.archive);
  } catch (error) { $('deleteScreenStatus').textContent = error.message; }
  finally { lockLibraryDialog('deleteScreenDialog', false); }
};

$('referenceCapture').onchange = async event => {
  const capture = event.target.value;
  if (!canLeaveSelection()) { event.target.value = state.capture || ''; return; }
  try { await loadScreen(state.name, { capture, view }); }
  catch (error) { toast(error.message); }
};
$('addCapture').onclick = () => {
  if (!canLeaveSelection()) return;
  $('alternateCaptureDialog').querySelector('form').reset();
  $('alternateCaptureStatus').textContent = '';
  $('alternateCaptureDialog').showModal();
};
$('importAlternateCapture').onclick = async () => {
  const name = state.name;
  const capture = $('alternateCaptureName').value.trim();
  const file = $('alternateCaptureImage').files[0];
  const status = $('alternateCaptureStatus');
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(capture) || !file) {
    status.textContent = 'Enter a lowercase capture name and choose a PNG.';
    return;
  }
  const button = $('importAlternateCapture');
  button.disabled = true;
  try {
    await api('/api/import-capture?name=' + encodeURIComponent(name) + captureQuery(capture), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: await asDataUrl(file) }),
    });
    $('alternateCaptureDialog').close();
    if (name === state.name && canLeaveSelection()) await loadScreen(name, { capture, view: 'source' });
  } catch (error) { status.textContent = error.message; toast(error.message); }
  finally { button.disabled = false; }
};
$('importScreen').onclick = async () => {
  const name = $('importName').value.trim();
  const file = $('importImage').files[0];
  if (!/^[a-zA-Z0-9_-]+$/.test(name) || !file) { $('importStatus').textContent = 'Enter a screen name and choose a PNG.'; return; }
  if (!canLeaveSelection()) return;
  const button = $('importScreen'); button.disabled = true;
  try {
    $('importStatus').textContent = 'Importing…';
    await api('/api/import-screen?name=' + encodeURIComponent(name), {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ image:await asDataUrl(file) })});
    await renderTree();
    if (!canLeaveSelection()) { setStatus(`Imported ${name}. Current edits kept; select it from the library when ready.`); return; }
    setWorkspaceDirty(false);
    await loadScreen(name, {view:'source'}); $('captureDialog').close(); $('importStatus').textContent = ''; setStatus('Screen imported. Detect boxes or draw the targets you need.');
  } catch (error) { $('importStatus').textContent = error.message; }
  finally { button.disabled = false; }
};
$('chooseProbe').onclick = () => $('probeFile').click();
$('probeFile').onchange = async () => {
  const generation = ++probeGeneration;
  const file = $('probeFile').files[0];
  const element = catalogElement(pinnedKey);
  const template = element?.filename || Object.values(element?.variants || {})[0]?.filename;
  if (!file || !template) return;
  if (file.size > 10 * 1024 * 1024) { $('probeResult').textContent = 'Choose a screenshot smaller than 10 MB.'; return; }
  $('probeResult').textContent = 'Matching…';
  try {
    const frame = await asDataUrl(file);
    const result = await api('/api/locate-template', { method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:state.name,template,frame}) });
    if (generation !== probeGeneration) return;
    $('probeResult').textContent = `Best image score: ${Number(result.confidence || 0).toFixed(3)} · x ${result.x}, y ${result.y}. Full-template preview; runtime matching may use a label-only region.`;
    if (result.width > 0 && result.height > 0) {
      const source = new Image(); source.src = frame; await source.decode();
      if (generation !== probeGeneration) return;
      const canvas = document.createElement('canvas'); canvas.width = source.naturalWidth; canvas.height = source.naturalHeight;
      const context = canvas.getContext('2d'); context.drawImage(source, 0, 0);
      context.strokeStyle = '#e0c27f'; context.lineWidth = 3;
      context.strokeRect(result.x, result.y, result.width, result.height);
      canvas.setAttribute('aria-label', 'Uploaded screenshot with best match outlined');
      canvas.style.width = '100%'; canvas.style.marginTop = '8px';
      $('probeResult').append(canvas);
    }
  } catch (error) { if (generation === probeGeneration) $('probeResult').textContent = error.message; }
  finally { $('probeFile').value = ''; }
};

// Clear dirty status only when the existing save handler has completed successfully.
const statusObserver = new MutationObserver(() => { if ($('status').textContent.startsWith('Saved options for ')) setWorkspaceDirty(false); });
statusObserver.observe($('status'), {childList:true,subtree:true});
async function openWorkspace() {
  const generation = screenLoadGeneration;
  refreshLibrary();
  const params = new URLSearchParams(location.search);
  const screen = params.get('screen');
  if (!screen) return;
  await workspaceStartup;
  let listing;
  let loaded;
  do {
    listing = latestLibraryRefresh;
    loaded = await listing;
  } while (listing !== latestLibraryRefresh);
  if (!loaded || generation !== screenLoadGeneration || selectedFile) return;
  if (!libraryNames.includes(screen)) {
    toast('Screen not found: ' + screen);
    return;
  }
  const element = params.get('element');
  await loadScreen(screen);
  if (!element || screenLoadGeneration !== generation + 1) return;
  if (state.elements.some(entry => entry.name === element)) activateWorkspaceElement(element);
  else toast('Element not found: ' + element);
}
openWorkspace().catch(error => toast(error.message));
syncWorkspace();

$('manageAppearances').onclick = async () => {
  if (!canLeaveSelection()) return;
  const dialog = $('appearancesDialog');
  const groups = $('appearanceGroups');
  const status = $('appearanceStatus');
  const screen = state.name;
  const endpoint = '/api/appearances?name=' + encodeURIComponent(screen);
  $('appearancesTitle').textContent = screen + ' · Appearances';
  dialog.showModal();
  const session = Symbol();
  dialog.session = session;

  async function refresh(message) {
    groups.replaceChildren();
    groups.inert = false;
    $('duplicateSets').inert = false;
    const selected = new Map();
    const note = $('noteAppearances');
    $('duplicateSets').replaceChildren();
    note.disabled = true;
    note.textContent = 'Add note…';
    status.textContent = 'Checking templates…';
    try {
      const view = await api(endpoint);
      if (dialog.session !== session) return;
      note.onclick = () => openReviewNote(screen, [...selected.values()], { revision: view.revision });
      const matches = new Map();
      let sets = 0;
      for (const issue of view.issues) {
        // Cross-control sharing is advisory. Only mark repeats within a control.
        if (!issue.duplicateOf || issue.severity !== 'error') continue;
        if (!matches.has(issue.duplicateOf)) matches.set(issue.duplicateOf, ++sets);
        matches.set(issue.file, matches.get(issue.duplicateOf));
      }
      const summary = sets === 1 ? matches.size + ' images are identical.'
        : sets ? sets + ' groups of identical images (' + matches.size + ' files).'
        : view.issues.length ? 'Review the file checks below.' : 'Images and references checked.';
      status.textContent = [message, summary].filter(Boolean).join(' ');
      if (view.issues.length) {
        const checks = document.createElement('details');
        const label = document.createElement('summary');
        label.textContent = 'File checks (' + view.issues.length + ')';
        checks.append(label);
        for (const issue of view.issues) {
          const line = document.createElement('p');
          line.className = issue.severity === 'error' ? 'error' : 'muted';
          line.textContent = issue.file + ' — ' + issue.message;
          checks.append(line);
          if (issue.severity === 'error' && !issue.duplicateOf) checks.open = true;
        }
        groups.append(checks);
      }
      const setsByNumber = new Map();
      for (const group of view.groups) {
        const heading = document.createElement('h3');
        heading.textContent = group.element + (group.state ? ' / ' + group.state : '');
        groups.append(heading);
        for (const file of group.files) {
          const row = document.createElement('div');
          row.className = 'appearance-row';
          const preview = document.createElement('img');
          preview.alt = file;
          preview.src = TM_BASE + '/file?path=' + encodeURIComponent('screens/' + screen + '/templates/' + file) + '&v=' + view.revision;
          const info = document.createElement('details');
          const caption = document.createElement('summary');
          caption.textContent = file.split('/').pop();
          const path = document.createElement('code');
          const relative = 'templates/' + file;
          path.textContent = relative;
          info.append(caption, path);
          const select = document.createElement('input');
          select.type = 'checkbox';
          select.setAttribute('aria-label', 'Select ' + file + ' for feedback');
          select.disabled = !group.usable.includes(file);
          const set = matches.get(relative);
          const updateSelection = () => {
            if (select.checked) selected.set(file, { element: group.element, variant: group.state || undefined, file: relative });
            else selected.delete(file);
            note.disabled = !selected.size;
            note.textContent = selected.size ? 'Add note (' + selected.size + ')…' : 'Add note…';
          };
          select.onchange = () => {
            updateSelection();
            setsByNumber.get(set)?.sync();
          };
          row.append(select, preview, info);
          if (set) {
            if (!setsByNumber.has(set)) setsByNumber.set(set, { members: [] });
            if (!select.disabled) setsByNumber.get(set).members.push({ select, updateSelection });
            row.classList.add('identical');
            const badge = document.createElement('span');
            badge.textContent = 'Identical · ' + set;
            row.append(badge);
          }
          for (const action of ['rename', 'remove']) {
            const button = document.createElement('button');
            button.textContent = action === 'rename' ? 'Rename' : 'Remove';
            button.disabled = !view.editable || (action === 'remove' && !group.usable.some(other => other !== file));
            button.onclick = async () => {
              let suffix;
              if (action === 'rename') {
                const parts = file.split('/').pop().split('.');
                suffix = prompt('Appearance name only. Element and state stay the same.', parts.length === 3 ? parts[1] : '');
                if (!suffix) return;
              } else if (!confirm('Remove ' + file + ' from matching? A hidden backup will stay beside the original.')) return;
              note.disabled = true;
              groups.inert = true;
              $('duplicateSets').inert = true;
              try {
                const result = await api(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action, file, suffix, revision: view.revision }) });
                if (dialog.session === session) await refresh((action === 'rename' ? 'Renamed to ' : 'Archived as ') + result.path);
              } catch (error) {
                if (dialog.session === session) await refresh(error.message);
              } finally {
                if (dialog.session === session) {
                  groups.inert = false;
                  $('duplicateSets').inert = false;
                }
              }
            };
            info.append(button);
          }
          groups.append(row);
        }
      }
      for (const [number, set] of setsByNumber) {
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.disabled = !set.members.length;
        set.sync = () => {
          const count = set.members.filter(member => member.select.checked).length;
          toggle.checked = count > 0 && count === set.members.length;
          toggle.indeterminate = count > 0 && count < set.members.length;
        };
        toggle.onchange = () => {
          for (const { select, updateSelection } of set.members) {
            select.checked = toggle.checked;
            updateSelection();
          }
          set.sync();
        };
        const label = document.createElement('label');
        label.append(toggle, 'Identical group ' + number);
        $('duplicateSets').append(label);
      }
    } catch (error) {
      if (dialog.session === session) status.textContent = error.message;
    }
  }
  await refresh();
};

// Review the saved crops, never the page under test or unsaved editor values.
$('noteElements').onclick = () => {
  const items = state.elements.filter(el => selectedElements.has(el.name)).flatMap(el => {
    const variants = el.variants ? Object.entries(el.variants) : [[undefined, el]];
    return variants.map(([variant, image]) => ({
      element: el.name, variant, file: 'templates/' + image.filename,
      capture: el.capture, boxIds: el.boxIds,
    }));
  });
  openReviewNote(state.name, items, { indexSha256: state.indexSha256 });
};

async function reviewFile(screen, file) {
  const path = 'screens/' + screen + '/' + file;
  const response = await fetch(TM_BASE + '/file?path=' + encodeURIComponent(path), { cache: 'no-store' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Could not check ' + file);
  const blob = await response.blob();
  if (!crypto.subtle) throw new Error('Open Template Manager on localhost or HTTPS to check file versions.');
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  return { blob, sha256 };
}

const notesEndpoint = '/api/review-notes';
let notesGeneration = 0;
async function refreshNotes() {
  const generation = ++notesGeneration;
  const list = $('savedNotes');
  const show = $('notesList').open;
  if (show) list.textContent = 'Checking notes…';
  try {
    const result = await api(notesEndpoint + (show ? '' : '?count'), { cache: 'no-store' });
    if (generation !== notesGeneration) return;
    $('reviewNotes').textContent = 'Review notes (' + (show ? result.length : result.count) + ')';
    if (!show) return;
    list.textContent = result.length ? '' : 'Select templates and choose Add note to leave feedback.';
    for (const saved of result) {
      if (saved.unreadable) {
        const warning = document.createElement('p');
        warning.textContent = 'Unable to read note ' + saved.id + '. Check the local review folder.';
        list.append(warning);
        continue;
      }
      const { screen, items, note, revision, indexSha256 } = saved.note;
      const row = document.createElement('button');
      const title = document.createElement('strong');
      title.textContent = screen + ' · ' + [...new Set(items.map(item => item.element))].join(', ');
      const state = document.createElement('small');
      state.textContent = saved.changed ? 'Changed' : 'Pending';
      state.classList.toggle('changed', saved.changed);
      const message = document.createElement('span');
      message.textContent = note.length > 200 ? note.slice(0, 200) + '…' : note;
      row.append(title, state, message);
      row.onclick = () => openReviewNote(screen, items, { revision, indexSha256 }, saved);
      list.append(row);
    }
  } catch (error) {
    if (generation === notesGeneration) list.textContent = 'Could not load notes. ' + error.message;
  }
}
$('reviewNotes').onclick = () => { $('notesList').showModal(); refreshNotes(); };
refreshNotes();

function openReviewNote(screen, items, version, saved) {
  if (!saved && items.length > 500) {
    const message = 'Select at most 500 templates per note. This selection includes ' + items.length + ' templates after expanding variants.';
    if ($('appearancesDialog').open) $('appearanceStatus').textContent = message;
    else setStatus(message, true);
    return;
  }
  const dialog = $('noteDialog');
  const list = $('noteItems');
  const text = $('noteText');
  const status = $('noteStatus');
  const save = $('noteExport');
  const check = $('noteCheck');
  const copy = $('copyNote');
  const indicator = $('noteSaveState');
  const close = $('closeNote');
  const urls = new Set();
  const original = [];
  const openedAt = saved?.note.openedAt ?? new Date().toISOString();
  const id = saved?.note.id ?? crypto.randomUUID?.();
  const session = Symbol();
  dialog.session = session;
  const active = () => dialog.open && dialog.session === session;
  const draft = () => ({ format: 'smart-vision-review/v1', screen, openedAt, ...version,
    note: text.value.trim(), items: original.map(entry => entry.item) });
  let timer;
  let pending;
  let current = false;
  const dirty = () => text.value.trim() !== (saved?.note.note ?? '');
  function sync() {
    save.disabled = !current || !text.value.trim();
    copy.disabled = !current || !text.value.trim() || !!pending;
  }
  function indicate(message, error = false) {
    indicator.classList.toggle('error', error);
    indicator.textContent = message;
  }
  // Serialize writes so a slower request cannot overwrite newer typing.
  async function flush() {
    clearTimeout(timer);
    if (pending) return pending;
    if (!dirty()) return true;
    pending = persistChanges().catch(error => {
      indicate('Not saved. ' + error.message, true);
      return false;
    }).finally(() => { pending = null; sync(); });
    sync();
    return pending;
  }
  async function persistChanges() {
    while (dirty()) {
      if (!text.value.trim()) {
        indicate('Restore the text or close to keep the last saved note.', true);
        return false;
      }
      indicate('Saving…');
      saved = await api(notesEndpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, token: saved?.token, draft: draft() }),
      });
    }
    indicate('Saved locally');
    return true;
  }
  text.oninput = () => {
    clearTimeout(timer);
    sync();
    indicate(dirty() ? 'Unsaved changes' : saved ? 'Saved locally' : '');
    timer = setTimeout(flush, 500);
  };
  function beforeUnload(event) {
    if (dirty() || pending) { event.preventDefault(); event.returnValue = true; }
  }
  window.addEventListener('beforeunload', beforeUnload);
  $('noteScreen').textContent = screen + ' · ' + items.length + (items.length === 1 ? ' template' : ' templates');
  list.replaceChildren();
  text.value = saved?.note.note ?? '';
  text.readOnly = true;
  indicate(saved ? 'Saved locally' : '');
  close.onclick = async () => {
    if (close.disabled) return;
    close.disabled = true;
    text.readOnly = true;
    const ok = await flush();
    close.disabled = false;
    if (!ok && !confirm('Discard unsaved changes and close? Any previously saved note will be kept.')) {
      text.readOnly = check.disabled || !original.length;
      return;
    }
    dialog.close();
  };
  dialog.oncancel = event => { event.preventDefault(); close.click(); };
  dialog.onclose = () => {
    clearTimeout(timer);
    window.removeEventListener('beforeunload', beforeUnload);
    for (const url of urls) URL.revokeObjectURL(url);
    list.replaceChildren();
    $('currentAppearances').replaceChildren();
    text.value = '';
    text.oninput = save.onclick = check.onclick = copy.onclick = close.onclick = dialog.oncancel = dialog.onclose = null;
    refreshNotes();
  };
  dialog.showModal();
  function preview(blob, label) {
    const image = document.createElement('img');
    image.alt = label;
    image.src = URL.createObjectURL(blob);
    urls.add(image.src);
    return image;
  }

  // Keep the reviewed selection frozen. Show siblings from the current
  // element/state separately, even if the note covered only the duplicates.
  function showCurrent(view) {
    if (!view?.editable) {
      $('currentAppearances').textContent = 'Could not confirm the current generated references. Check the screen files.';
      return;
    }
    for (const group of view.groups) {
      if (!items.some(item => item.element === group.element && (item.variant ?? '') === group.state)) continue;
      const heading = document.createElement('h3');
      heading.textContent = 'Now in ' + [group.element, group.state].filter(Boolean).join(' / ');
      const strip = document.createElement('div');
      for (const file of group.usable) {
        const image = document.createElement('img');
        image.alt = 'Current appearance ' + file;
        image.loading = 'lazy';
        image.src = TM_BASE + '/file?path=' + encodeURIComponent('screens/' + screen + '/templates/' + file) + '&v=' + view.revision;
        const figure = document.createElement('figure');
        const caption = document.createElement('figcaption');
        caption.textContent = file.split('/').pop();
        figure.append(image, caption);
        strip.append(figure);
      }
      if (!strip.childElementCount) strip.textContent = 'No readable images.';
      $('currentAppearances').append(heading, strip);
    }
  }

  async function verify(action) {
    $('currentAppearances').replaceChildren();
    current = false;
    sync();
    check.disabled = true;
    status.classList.remove('stale');
    status.textContent = 'Checking saved templates…';
    try {
      if (!id) throw new Error('Open Template Manager on localhost to save notes.');
      // Freeze handoff text through the final source check and clipboard write.
      if (action) text.readOnly = true;
      if (action === 'copy' && (!await flush() || !active() || close.disabled)) {
        if (active()) status.textContent = 'Copy cancelled. Check the save status.';
        return;
      }
      const files = await Promise.all(items.map(item => reviewFile(screen, item.file)));
      const archived = !original.length && saved ? await Promise.all(items.map(async item => {
        const result = await fetch(TM_BASE + notesEndpoint + '?id=' + id + '&hash=' + item.sha256);
        if (!result.ok) throw new Error('Original preview unavailable.');
        return result.blob();
      })) : null;
      const view = version.revision
        ? await api('/api/appearances?name=' + encodeURIComponent(screen), { cache: 'no-store' }).catch(() => null)
        : null;
      const sameSource = version.revision
        ? view?.revision === version.revision
        : (await reviewFile(screen, 'index.json'))?.sha256 === version.indexSha256;
      if (!active()) return;
      if (!original.length) {
        if (!archived && (!sameSource || files.some(file => !file))) {
          status.textContent = 'Selection changed. Reload the screen and select the templates again.';
          return;
        }
        for (const [i, item] of items.entries()) {
          const row = document.createElement('div');
          const name = document.createElement('strong');
          const path = document.createElement('code');
          name.textContent = [item.element, item.variant].filter(Boolean).join(' / ');
          path.textContent = item.file;
          const caption = document.createElement('div');
          caption.append(name, path);
          const after = document.createElement('div');
          row.append(preview(archived ? archived[i] : files[i].blob, 'Reviewed ' + item.file), caption, after);
          list.append(row);
          original.push({ item: archived ? item : { ...item, sha256: files[i].sha256 }, after });
        }
      }
      let changed = false;
      for (const [i, { item, after }] of original.entries()) {
        const previous = after.querySelector('img');
        if (previous) {
          URL.revokeObjectURL(previous.src);
          urls.delete(previous.src);
        }
        after.replaceChildren();
        const unchanged = files[i]?.sha256 === item.sha256;
        after.classList.toggle('unchanged', unchanged);
        if (unchanged) {
          after.textContent = 'Unchanged';
          continue;
        }
        changed = true;
        after.textContent = files[i] ? 'Now' : 'File missing';
        if (files[i]) after.append(preview(files[i].blob, 'Current ' + item.file));
      }
      if (changed || !sameSource) {
        if (version.revision) showCurrent(view);
        status.classList.add('stale');
        status.textContent = changed
          ? 'Changed since review. Original previews are on the left. Reload before starting a new note.'
          : 'Changed since review. The screen definition changed. Reload before starting a new note.';
        return;
      }
      current = true;
      status.textContent = 'Selection matches the saved files.';
      if (!action || close.disabled || !text.value.trim()) return;
      if (action === 'copy') {
        const instruction = 'Review the Template Manager note at ' + JSON.stringify(saved.path) +
          '. First verify the SHA-256 of note.json is ' + saved.token +
          '. Stop and ask if it differs. Verify the selected crop hashes and the screen revision or index hash before editing. Stop if they changed. Preserve unrelated appearances, address my feedback and show me the before and after with test results.';
        try {
          await navigator.clipboard.writeText(instruction);
          status.textContent = 'Copied. Paste into your agent conversation.';
        } catch { prompt('Copy this instruction for your agent', instruction); }
        return;
      }
      const note = draft();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(note, null, 2)], { type: 'application/json' }));
      link.download = screen + '-review.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      status.textContent = 'Note exported. Share the JSON file with your agent, then check for changes here.';
    } catch (error) {
      if (active()) status.textContent = 'Could not verify the selection. ' + error.message;
    } finally {
      if (active()) {
        check.disabled = false;
        text.readOnly = close.disabled || !original.length;
        sync();
      }
    }
  }
  check.onclick = () => verify(false);
  save.onclick = () => verify('export');
  copy.onclick = () => verify('copy');
  verify(false);
}
