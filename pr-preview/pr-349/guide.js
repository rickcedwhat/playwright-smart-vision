for (const block of document.querySelectorAll('.snippet')) {
  const button = document.createElement('button');
  button.textContent = 'Copy';
  button.setAttribute('aria-live', 'polite');
  button.onclick = async () => {
    const code = block.querySelector('code');
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = 'Copied';
    } catch {
      window.getSelection().selectAllChildren(code);
      button.textContent = 'Selected';
    }
    setTimeout(() => (button.textContent = 'Copy'), 1600);
  };
  block.prepend(button);
}

// The Markdown remains a list of expandable screenshots without JavaScript.
for (const group of document.querySelectorAll('.outcomes')) {
  const controls = document.createElement('div');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Save outcome');
  const panels = Array.from(group.querySelectorAll('details'));
  panels.forEach((panel, index) => {
    const button = document.createElement('button');
    const summary = panel.querySelector('summary');
    button.textContent = summary.textContent;
    summary.hidden = true;
    panel.open = true;
    button.onclick = () => {
      panels.forEach((item, i) => {
        item.hidden = i !== index;
        controls.children[i].setAttribute('aria-pressed', String(i === index));
      });
    };
    controls.append(button);
  });
  group.prepend(controls);
  controls.firstElementChild.click();
}
