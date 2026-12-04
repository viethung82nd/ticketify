import { useEffect, useRef } from 'react';

/**
 * A ref whose element takes focus when it mounts, if `enabled`: for a panel that replaces the
 * control the user was on (that control is gone, so focus would otherwise fall to `<body>`).
 * Give the element `tabIndex={-1}` and `data-focus-target` (no focus ring on a heading).
 */
export function useFocusOnMount<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (enabled) ref.current?.focus();
  }, [enabled]);
  return ref;
}
