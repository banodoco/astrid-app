// Replacing a counter's child on every tick also invalidates the :has()
// selectors above the editor. Keep the text node for the life of the label.
export function updateJourneyText(label: HTMLElement, value: string) {
  const text = label.firstChild;
  if (text?.nodeType === Node.TEXT_NODE && !text.nextSibling) {
    if (text.nodeValue !== value) text.nodeValue = value;
  } else if (text || value) {
    label.textContent = value;
  }
}
