import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import Avatar, { avatarTone } from './Avatar';
import ConditionTag from './ConditionTag';

describe('ConditionTag', () => {
  it.each([
    ['M', 'bg-success-bg'], ['NM', 'bg-success-bg'], ['VG+', 'bg-primary-bg'], ['VG', 'bg-warn-bg'],
    ['VG-', 'bg-warn-bg'], ['G+', 'bg-warn-bg'], ['G', 'bg-warn-bg'], ['F', 'bg-danger-bg'], ['P', 'bg-danger-bg'],
    [' nm ', 'bg-success-bg'], // typed by hand: the field is free text
    ['sealed', 'bg-bg'],
  ])('tints %s with %s', (condition, tint) => {
    render(<ConditionTag condition={condition} />);
    expect(screen.getByText(condition.trim())).toHaveClass(tint);
  });
});

describe('Avatar', () => {
  it('shows the initial, hidden from screen readers since the name is beside it', () => {
    render(<Avatar owner={{ id: 'o1', name: 'kevin' }} />);
    expect(screen.getByText('K')).toHaveAttribute('aria-hidden', 'true');
  });

  it('keeps one color per owner, and spreads owners across the colors', () => {
    expect(avatarTone('o1')).toBe(avatarTone('o1'));
    const tones = new Set(Array.from({ length: 30 }, (_, i) => avatarTone(`owner-${i}`)));
    expect(tones.size).toBe(3);
  });
});
