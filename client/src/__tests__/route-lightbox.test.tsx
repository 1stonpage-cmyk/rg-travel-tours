/**
 * `RouteLightbox` (owner decision 2026-12-02) — open/close/next/prev,
 * keyboard arrows, Esc, backdrop click, and focus restore. Built on the
 * existing `Dialog` (focus trap, scroll lock, portal already proven
 * elsewhere), so this file only proves what THIS component adds.
 */
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import RouteLightbox from '@/components/transfer/RouteLightbox';

const IMAGES = [
  { path: '/api/route-photos/one.jpg', altText: 'Photo one' },
  { path: '/api/route-photos/two.jpg', altText: 'Photo two' },
  { path: '/api/route-photos/three.jpg', altText: 'Photo three' },
];

/** A stateful host, the way `TransferRoutePage`/`PopularTransfers` actually drive this component. */
function Host({ initialIndex = 0 }: { initialIndex?: number }) {
  const [index, setIndex] = useState(initialIndex);
  return (
    <div>
      <button type="button" onClick={() => setIndex(0)}>
        Open trigger
      </button>
      <RouteLightbox
        images={IMAGES}
        index={index}
        onIndexChange={setIndex}
        onClose={() => setIndex(-1)}
      />
    </div>
  );
}

describe('RouteLightbox', () => {
  it('renders nothing when index is -1', () => {
    render(<Host initialIndex={-1} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the current photo, its alt text as the caption, and a position counter', () => {
    render(<Host initialIndex={1} />);
    const dialog = screen.getByRole('dialog');
    expect(screen.getByAltText('Photo two')).toHaveAttribute('src', '/api/route-photos/two.jpg');
    expect(dialog).toHaveTextContent('Photo two');
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
  });

  it('Next/Previous buttons wrap around the ends', async () => {
    const user = userEvent.setup();
    render(<Host initialIndex={0} />);

    // Previous from index 0 wraps to the LAST photo.
    await user.click(screen.getByRole('button', { name: /previous photo/i }));
    expect(screen.getByAltText('Photo three')).toBeInTheDocument();

    // Next from the last photo wraps back to the FIRST.
    await user.click(screen.getByRole('button', { name: /next photo/i }));
    expect(screen.getByAltText('Photo one')).toBeInTheDocument();
  });

  it('the right arrow key advances to the next photo', async () => {
    const user = userEvent.setup();
    render(<Host initialIndex={0} />);
    expect(screen.getByAltText('Photo one')).toBeInTheDocument();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByAltText('Photo two')).toBeInTheDocument();

    await user.keyboard('{ArrowLeft}');
    expect(screen.getByAltText('Photo one')).toBeInTheDocument();
  });

  it('closes on Escape and restores focus to the trigger', async () => {
    const user = userEvent.setup();
    render(<Host initialIndex={-1} />);
    const trigger = screen.getByRole('button', { name: 'Open trigger' });
    trigger.focus();
    await user.click(trigger);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('closes on a backdrop click', async () => {
    const user = userEvent.setup();
    render(<Host initialIndex={0} />);
    const dialog = await screen.findByRole('dialog');
    const backdrop = dialog.parentElement!.querySelector('[aria-hidden="true"]') as HTMLElement;

    await user.click(backdrop);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes on the X button', async () => {
    const user = userEvent.setup();
    render(<Host initialIndex={0} />);
    await screen.findByRole('dialog');

    await user.click(screen.getByRole('button', { name: /close/i }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows no Next/Previous controls for a single-image gallery', () => {
    function SingleHost() {
      const [index, setIndex] = useState(0);
      return (
        <RouteLightbox
          images={[IMAGES[0]!]}
          index={index}
          onIndexChange={setIndex}
          onClose={() => setIndex(-1)}
        />
      );
    }
    render(<SingleHost />);
    expect(screen.queryByRole('button', { name: /next photo/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /previous photo/i })).not.toBeInTheDocument();
  });
});
