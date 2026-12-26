/**
 * The app shows an item with everything that is on the screen at first. The page builder runs
 * this in a browser, so it can't use anything from outside the function.
 */
export function isSettled(root: ParentNode | void): boolean {
  const detail = (root ?? document).querySelector('.detail');
  const isEmpty = !detail?.querySelector('.recipe-list > article');
  // Without recipes there are no tabs either, or else they are on their way.
  if (!detail || (isEmpty && !detail.querySelector('.recipe-list > .empty-state'))) return false;
  if (isEmpty && detail.querySelector('.machine-tab')) return false;
  if (detail.querySelector('[aria-busy="true"], .loading-progress')) return false;
  const { top, bottom } = detail.getBoundingClientRect();
  return ![...detail.querySelectorAll('.icon-skeleton')].some((icon) => {
    const place = icon.getBoundingClientRect();
    return place.width > 0 && place.bottom > top && place.top < bottom;
  });
}
