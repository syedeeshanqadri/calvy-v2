"use client";
// Extras on /booking/return that need this browser's memory. The page is complete without them: every piece starts as the server's own markup,
// and if its code fails, the boundary puts that markup back.
import { Component, useEffect, useState, type ReactNode } from "react";
import { confirmMyBooking, loadBooker, type MyBooking } from "@/lib/bookAgain";
import { CreateAccountOffer } from "@/components/booking/CreateAccountOffer";
import { AnotherBooking } from "@/components/booking/AnotherBooking";

export class Enhancement extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

/** The booking this tab made for this order, if it kept one. Marks it confirmed, so "book another" knows the date is taken. */
function useMine(slug: string, orderId: string): MyBooking | null {
  const [mine, setMine] = useState<MyBooking | null>(null);
  useEffect(() => {
    try { setMine(confirmMyBooking(slug, orderId)); } catch {} // eslint-disable-line react-hooks/set-state-in-effect
  }, [slug, orderId]);
  return mine;
}

export function ForRow({ slug, orderId }: { slug: string; orderId: string }) {
  const mine = useMine(slug, orderId);
  if (!mine) return null;
  return (
    <div className="flex justify-between gap-3">
      <span className="text-[#6b6b80]">For</span>
      <span className="font-medium text-right">{mine.patient}</span>
    </div>
  );
}

export function AccountOffer({ slug }: { slug: string }) {
  const [email, setEmail] = useState("");
  useEffect(() => {
    try { setEmail(loadBooker(slug)?.email ?? ""); } catch {} // eslint-disable-line react-hooks/set-state-in-effect
  }, [slug]);
  return <CreateAccountOffer email={email} />;
}

/** `children` is the server's plain "Book another" link, kept unless this tab remembers what was booked. */
export function BookAnother({ slug, orderId, children }: { slug: string; orderId: string; children: ReactNode }) {
  const mine = useMine(slug, orderId);
  if (!mine?.serviceIds?.length) return children;
  return <AnotherBooking slug={slug} bookPath={`/${slug}/book`} serviceIds={mine.serviceIds} staffId={mine.staffId ?? null} date={mine.date} appointmentWord="appointment" />;
}
