/**
 * @covers tools/app-shell/src/components/copilot/ChatView.jsx
 */
import * as React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/i18n', () => ({
  useUI: () => (key, params) => (params?.count ? `${key}:${params.count}` : key),
}));

import { ChatView } from '../ChatView.jsx';

// jsdom has no layout: every element is 1000px of content in a 400px area, and scrollTop is a plain value.
const layout = { scrollHeight: 1000, clientHeight: 400 };
const tops = new WeakMap();
let resize;

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Object.defineProperties(HTMLElement.prototype, {
    scrollHeight: { configurable: true, get: () => layout.scrollHeight },
    clientHeight: { configurable: true, get: () => layout.clientHeight },
    scrollTop: {
      configurable: true,
      get() { return tops.get(this) ?? 0; },
      set(value) { tops.set(this, value); },
    },
  });
});
afterAll(() => {
  delete HTMLElement.prototype.scrollHeight;
  delete HTMLElement.prototype.clientHeight;
  delete HTMLElement.prototype.scrollTop;
});
beforeEach(() => {
  layout.scrollHeight = 1000;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { resize = callback; }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => vi.unstubAllGlobals());

const area = () => screen.getByTestId('MessageScroll__61b427');
const pill = () => screen.queryByTestId('NewMessages__61b427');
const me = (id, text = 'hola') => ({ id, role: 'user', text });
const bot = (id, text = 'respuesta') => ({ id, role: 'copilot', text });
const history = [me('u1'), bot('a1', 'uno')];

function setup(messages = history, props = {}) {
  const view = render(<ChatView conversationKey="c1" messages={messages} {...props} />);
  const update = (next, more = {}) => view.rerender(
    <ChatView conversationKey="c1" messages={next} {...props} {...more} />,
  );
  return { ...view, update };
}
const scrollTo = (top) => {
  area().scrollTop = top;
  fireEvent.scroll(area());
};
const readAbove = () => scrollTo(100);

describe('ChatView opens at the last message', () => {
  it('sets scrollTop to scrollHeight on mount and on another conversation, never smoothly', () => {
    const { update } = setup();
    expect(area().scrollTop).toBe(1000);
    readAbove();
    layout.scrollHeight = 2000;
    update([me('u9'), bot('a9')], { conversationKey: 'c2' });
    expect(area().scrollTop).toBe(2000);
    expect(pill()).toBeNull();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('stays at the end while history loads in steps', () => {
    const { update } = setup([]);
    layout.scrollHeight = 1500;
    update(history);
    expect(area().scrollTop).toBe(1500);
    layout.scrollHeight = 1800;
    update([...history, { id: 'support-1', role: 'copilot', text: 'soy soporte', fromSupport: true }]);
    expect(area().scrollTop).toBe(1800);
    expect(pill()).toBeNull();
  });

  it('follows content that grows without a new message, only while at the bottom', () => {
    setup();
    layout.scrollHeight = 1200;
    act(() => resize());
    expect(area().scrollTop).toBe(1200);
    readAbove();
    layout.scrollHeight = 1400;
    act(() => resize());
    expect(area().scrollTop).toBe(100);
  });

  it('a scroll event left behind by grown content does not unpin', () => {
    const { update } = setup();
    layout.scrollHeight = 1600;
    fireEvent.scroll(area());
    update([...history, bot('a2')]);
    expect(area().scrollTop).toBe(1600);
  });
});

describe('ChatView while reading above', () => {
  it('a new message at the bottom is followed', () => {
    const { update } = setup();
    scrollTo(560); // 40px from the end still counts as the bottom
    layout.scrollHeight = 1100;
    update([...history, bot('a2')]);
    expect(area().scrollTop).toBe(1100);
    expect(pill()).toBeNull();
  });

  it('keeps the position and counts each new reply once, streaming included', () => {
    const { update } = setup();
    readAbove();
    update([...history, bot('a2', '')]); // nothing to show yet
    expect(pill()).toBeNull();
    update([...history, bot('a2', 'Ho')]);
    expect(area().scrollTop).toBe(100);
    expect(pill()).toHaveTextContent('copilotNewMessagesOne:1');
    update([...history, bot('a2', 'Hola, ya')]);
    expect(pill()).toHaveTextContent('copilotNewMessagesOne:1');
    update([...history, bot('a2', 'Hola, ya'), bot('support-2', 'otra')]);
    expect(pill()).toHaveTextContent('copilotNewMessagesMany:2');
    expect(pill().closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('does not count a message again when it is removed and re-added or changes its id', () => {
    const { update } = setup();
    readAbove();
    update([me('u1')]);
    update(history);
    update([history[0], bot('stored-1', 'uno')]);
    expect(pill()).toBeNull();
  });

  it('the pill goes to the end and clears', () => {
    const { update } = setup();
    readAbove();
    update([...history, bot('a2')]);
    area().scrollTo = ({ top }) => { area().scrollTop = top; };
    fireEvent.click(pill());
    expect(area().scrollTop).toBe(1000);
    expect(pill()).toBeNull();
  });

  it('the pill scrolls smoothly unless reduced motion is asked for', () => {
    const scroll = vi.fn();
    const { update } = setup();
    area().scrollTo = scroll;
    for (const [reduced, behavior, id] of [[false, 'smooth', 'a2'], [true, 'auto', 'a3']]) {
      vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
      readAbove();
      update([...history, bot(id, id)]);
      fireEvent.click(pill());
      expect(scroll).toHaveBeenLastCalledWith({ top: 1000, behavior });
      scrollTo(600); // where the browser's scroll ends
    }
  });

  it('reaching the bottom by hand clears the count', () => {
    const { update } = setup();
    readAbove();
    update([...history, bot('a2')]);
    scrollTo(600);
    expect(pill()).toBeNull();
  });

  it('the user sending always goes to the end', () => {
    const onSubmit = vi.fn();
    const { update } = setup(history, { input: 'va', onSubmit });
    readAbove();
    fireEvent.keyDown(screen.getByTestId('Input__61b427'), { key: 'Enter' });
    expect(area().scrollTop).toBe(1000);
    expect(onSubmit).toHaveBeenCalled();
    readAbove();
    update([...history, me('u2')]); // sent from outside the box
    expect(area().scrollTop).toBe(1000);
    expect(pill()).toBeNull();
  });
});

describe('ChatView text box size', () => {
  it('rests at two lines and grows up to six', () => {
    render(<ChatView messages={[]} />);
    const box = screen.getByTestId('Input__61b427');
    expect(box).toHaveAttribute('rows', '2');
    expect(box.className).toContain('min-h-[3.5rem]');
    expect(box.className).toContain('max-h-[8.5rem]');
  });
});
