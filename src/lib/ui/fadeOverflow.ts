/** Marks the sides where a sideways scroller has more, so its edges can fade. */
export function fadeOverflow(node: HTMLElement) {
  const update = () => {
    const hidden = node.scrollWidth - node.clientWidth;
    node.classList.toggle('fade-left', node.scrollLeft > 1);
    node.classList.toggle('fade-right', node.scrollLeft < hidden - 1);
  };
  update();
  node.addEventListener('scroll', update, { passive: true });
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
  observer?.observe(node);
  if (node.firstElementChild) observer?.observe(node.firstElementChild);
  return {
    destroy() {
      node.removeEventListener('scroll', update);
      observer?.disconnect();
    },
  };
}
