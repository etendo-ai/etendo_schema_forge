import { useInRouterContext, useNavigate } from 'react-router-dom';

/**
 * `useNavigate()` that does not throw when the component renders outside a router (isolated tests,
 * embeds): it returns `null` there. Whether a component sits in a router never changes during its
 * lifetime, so the conditional hook call keeps a stable hook order.
 *
 * @returns {import('react-router-dom').NavigateFunction | null}
 */
export function useOptionalNavigate() {
  const inRouter = useInRouterContext();
  // eslint-disable-next-line react-hooks/rules-of-hooks -- inRouter is constant for a mounted component
  return inRouter ? useNavigate() : null;
}
