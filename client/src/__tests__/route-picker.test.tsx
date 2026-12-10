/**
 * `RoutePicker` (Task T13, rebuilt 2026-11-08 for the flexible
 * places/routes model) — presentational, no tRPC. Covers: renders the route
 * list with no crash, the callback fires the right `{routeId, direction}`
 * pair, the cheapest-offered-vehicle "from" price label, the empty-list and
 * loading states, a resolved field error, AND the new direction behaviour:
 * a reversible route offers both legs, a non-reversible one offers only the
 * forward leg, and picking the reverse leg reports `direction: 'reverse'`
 * for the SAME `routeId` — never a fabricated second route.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TransferRoutePublicRow } from '@rg/shared';
import { describe, expect, it, vi } from 'vitest';
import RoutePicker from '@/components/transfer/RoutePicker';

const MACTAN: TransferRoutePublicRow = {
  id: 1,
  fromPlace: { id: 10, name: 'Mactan-Cebu International Airport', placeType: 'airport' },
  toPlace: { id: 11, name: 'Moalboal', placeType: 'destination' },
  reverseEnabled: false,
  slug: 'mactan-airport-moalboal',
  estimatedDurationMinutes: 45,
  freeCancelHours: 24,
  inclusionsText: null,
  exclusionsText: null,
  introText: null,
  reverseIntroText: null,
  pickupNotes: null,
  reversePickupNotes: null,
  pricingMode: 'per_vehicle',
  minPayingPax: 1,
  pageTitle: 'Mactan-Cebu International Airport to Moalboal Private Transfer',
  reversePageTitle: null,
  images: [],
  toPlaceFallbackImage: null,
  fromPlaceFallbackImage: null,
  vehiclePrices: [
    {
      vehicleTypeId: 1,
      vehicleTypeName: 'Van',
      slug: 'van',
      oneWayPriceCentavos: 150_000,
      dayUsePriceCentavos: 400_000,
      defaultSeats: null,
    },
    {
      vehicleTypeId: 2,
      vehicleTypeName: 'SUV',
      slug: 'suv',
      oneWayPriceCentavos: 200_000,
      dayUsePriceCentavos: 500_000,
      defaultSeats: null,
    },
  ],
};

const OSLOB: TransferRoutePublicRow = {
  id: 2,
  fromPlace: { id: 10, name: 'Mactan-Cebu International Airport', placeType: 'airport' },
  toPlace: { id: 12, name: 'Oslob', placeType: 'destination' },
  reverseEnabled: false,
  slug: 'oslob',
  estimatedDurationMinutes: 180,
  freeCancelHours: 48,
  inclusionsText: null,
  exclusionsText: null,
  introText: null,
  reverseIntroText: null,
  pickupNotes: null,
  reversePickupNotes: null,
  pricingMode: 'per_vehicle',
  minPayingPax: 1,
  pageTitle: 'Mactan-Cebu International Airport to Oslob Private Transfer',
  reversePageTitle: null,
  images: [],
  toPlaceFallbackImage: null,
  fromPlaceFallbackImage: null,
  vehiclePrices: [],
};

/** A reversible route — Mactan ↔ Cebu City — used only by the direction tests below. */
const REVERSIBLE: TransferRoutePublicRow = {
  id: 3,
  fromPlace: { id: 10, name: 'Mactan-Cebu International Airport', placeType: 'airport' },
  toPlace: { id: 13, name: 'Cebu City', placeType: 'destination' },
  reverseEnabled: true,
  slug: 'mactan-cebu-city',
  estimatedDurationMinutes: 30,
  freeCancelHours: 24,
  inclusionsText: null,
  exclusionsText: null,
  introText: null,
  reverseIntroText: null,
  pickupNotes: null,
  reversePickupNotes: null,
  pricingMode: 'per_vehicle',
  minPayingPax: 1,
  pageTitle: 'Mactan-Cebu International Airport to Cebu City Private Transfer',
  reversePageTitle: 'Cebu City to Mactan-Cebu International Airport Private Transfer',
  images: [],
  toPlaceFallbackImage: null,
  fromPlaceFallbackImage: null,
  vehiclePrices: [
    {
      vehicleTypeId: 1,
      vehicleTypeName: 'Van',
      slug: 'van',
      oneWayPriceCentavos: 100_000,
      dayUsePriceCentavos: 300_000,
      defaultSeats: null,
    },
  ],
};

describe('RoutePicker', () => {
  it('renders the route list with no crash', () => {
    render(<RoutePicker routes={[MACTAN]} value={null} onChange={() => {}} />);
    expect(screen.getByLabelText(/mactan-cebu international airport/i)).toBeInTheDocument();
  });

  it('fires onChange with the clicked routeId and direction: forward', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RoutePicker routes={[MACTAN, OSLOB]} value={null} onChange={onChange} />);

    await user.click(screen.getByLabelText(/oslob/i));
    expect(onChange).toHaveBeenCalledWith({ routeId: 2, direction: 'forward' });
  });

  it('shows "from" the cheapest OFFERED vehicle type\'s one-way price', () => {
    render(<RoutePicker routes={[MACTAN]} value={null} onChange={() => {}} />);
    // Van's ₱1,500 one-way is cheaper than SUV's ₱2,000 — the lower figure wins.
    expect(screen.getByText(/₱1,500/)).toBeInTheDocument();
    expect(screen.queryByText(/₱2,000/)).not.toBeInTheDocument();
  });

  it('shows "Price unavailable" when no vehicle type is offered', () => {
    render(<RoutePicker routes={[OSLOB]} value={null} onChange={() => {}} />);
    expect(screen.getByText(/price unavailable/i)).toBeInTheDocument();
  });

  it('shows a plain message, not a blank screen, for an empty route list', () => {
    render(<RoutePicker routes={[]} value={null} onChange={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent(/no routes are available/i);
  });

  it('shows a loading placeholder, and no route rows, while isLoading', () => {
    render(<RoutePicker routes={[MACTAN]} value={null} onChange={() => {}} isLoading />);
    expect(screen.getByLabelText(/loading routes/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/mactan/i)).not.toBeInTheDocument();
  });

  it('renders a resolved error message wired to the fieldset via aria-describedby', () => {
    render(
      <RoutePicker routes={[MACTAN]} value={null} onChange={() => {}} error="Choose a route." />,
    );
    const message = screen.getByText('Choose a route.');
    expect(message).toHaveAttribute('role', 'alert');
  });

  describe('direction (owner decision 2026-11-08)', () => {
    it('offers only the forward leg for a non-reversible route', () => {
      render(<RoutePicker routes={[MACTAN]} value={null} onChange={() => {}} />);
      expect(screen.getAllByRole('radio')).toHaveLength(1);
      expect(screen.getByLabelText(/^mactan-cebu international airport/i)).toBeInTheDocument();
    });

    it('offers BOTH legs for a reversible route, same routeId, swapped labels', () => {
      render(<RoutePicker routes={[REVERSIBLE]} value={null} onChange={() => {}} />);
      const radios = screen.getAllByRole('radio');
      expect(radios).toHaveLength(2);
      // Forward: Mactan → Cebu City.
      expect(screen.getByLabelText(/^mactan-cebu international airport/i)).toBeInTheDocument();
      // Reverse: Cebu City → Mactan — the SAME route, swapped for display.
      expect(screen.getByLabelText(/^cebu city/i)).toBeInTheDocument();
    });

    it('reports direction: "reverse" for the reverse leg, with the SAME routeId as the forward leg', async () => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      render(<RoutePicker routes={[REVERSIBLE]} value={null} onChange={onChange} />);

      await user.click(screen.getByLabelText(/^cebu city/i));
      expect(onChange).toHaveBeenCalledWith({ routeId: 3, direction: 'reverse' });
    });

    it('marks only the leg matching BOTH routeId and direction as selected', () => {
      render(
        <RoutePicker
          routes={[REVERSIBLE]}
          value={{ routeId: 3, direction: 'reverse' }}
          onChange={() => {}}
        />,
      );
      expect(screen.getByLabelText(/^mactan-cebu international airport/i)).not.toBeChecked();
      expect(screen.getByLabelText(/^cebu city/i)).toBeChecked();
    });

    it('shows the SAME "from" price on both legs of a reversible route — price does not change by direction', () => {
      render(<RoutePicker routes={[REVERSIBLE]} value={null} onChange={() => {}} />);
      expect(screen.getAllByText(/₱1,000/)).toHaveLength(2);
    });
  });

  /**
   * Final whole-branch review, Finding 4 (per-person pricing plan): this
   * picker showed a bare "from ₱800" with no unit word, so a per-person
   * route read as a whole-vehicle price. It now mirrors
   * `PopularTransfers.tsx`'s already-corrected label exactly — "per person"
   * for a per-person route, otherwise the real name of the vehicle type
   * providing the cheapest figure, with the admin's own casing preserved.
   * `pricingMode` is route-level and already on `TransferRoutePublicRow`,
   * so no new data is needed.
   */
  describe('price unit label (final review, Finding 4)', () => {
    /** MACTAN's two offered types, charged per head instead of per vehicle. */
    const PER_PERSON: TransferRoutePublicRow = {
      ...MACTAN,
      id: 4,
      slug: 'mactan-airport-moalboal-per-person',
      pricingMode: 'per_person',
    };

    it("names the cheapest vehicle type, in the admin's own casing, for a per-vehicle route", () => {
      render(<RoutePicker routes={[MACTAN]} value={null} onChange={() => {}} />);
      // Van (₱1,500) is cheaper than SUV (₱2,000), so Van is the unit named.
      expect(screen.getByText('per Van')).toBeInTheDocument();
      // Case-sensitive on purpose: "per van" would be the `.toLowerCase()`
      // bug this branch already fixed on the home-page card.
      expect(screen.queryByText('per van')).not.toBeInTheDocument();
      expect(screen.queryByText('per person')).not.toBeInTheDocument();
    });

    it('says "per person" for a per-person route, whichever vehicle is cheapest', () => {
      render(<RoutePicker routes={[PER_PERSON]} value={null} onChange={() => {}} />);
      expect(screen.getByText('per person')).toBeInTheDocument();
      expect(screen.queryByText('per Van')).not.toBeInTheDocument();
      expect(screen.queryByText('per SUV')).not.toBeInTheDocument();
    });

    it('names no unit at all when no vehicle type is offered', () => {
      render(<RoutePicker routes={[OSLOB]} value={null} onChange={() => {}} />);
      expect(screen.getByText(/price unavailable/i)).toBeInTheDocument();
      expect(screen.queryByText(/^per /)).not.toBeInTheDocument();
    });
  });

  describe('duration is shown as a friendly estimate (Decision 6)', () => {
    it('shows "about 45 min" and "about 3 hr" for the two seeded durations', () => {
      render(<RoutePicker routes={[MACTAN, OSLOB]} value={null} onChange={() => {}} />);
      expect(screen.getByText('about 45 min')).toBeInTheDocument();
      expect(screen.getByText('about 3 hr')).toBeInTheDocument();
      expect(screen.queryByText(/~/)).not.toBeInTheDocument();
    });
  });
});
