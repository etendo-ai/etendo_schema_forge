import { useNavigate } from 'react-router-dom';

/**
 * `useNavigate()` that does not throw when the component renders outside a router (isolated tests,
 * embeds): it returns `null` there.
 *
 * `useNavigate()` asserts "inside a router" first and throws, so a throw here is the no-router case.
 * Catching it (instead of probing `useInRouterContext`) keeps the hook working with the many test
 * suites that mock `react-router-dom` with only the exports they need. Whether a component sits in a
 * router never changes during its lifetime, so the hook order stays stable across renders.
 *
 * @returns {import('react-router-dom').NavigateFunction | null}
 */
export function useOptionalNavigate() {
  try {
    return useNavigate();
  } catch {
    return null;
  }
}
