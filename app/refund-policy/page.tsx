import Link from "next/link";
import { CONTACT, SUPPORT_EMAIL } from "@/lib/site";
import type { Metadata } from "next";
import { LegalLayout } from "@/components/legal/LegalLayout";

export const metadata: Metadata = {
  title: "Refund & Cancellation Policy · Calvy",
  description: "Calvy refund and cancellation policy: the ₹10 booking confirmation fee, service fees and refunds by businesses, Calvy plans are non-refundable and can be cancelled any time.",
  alternates: { canonical: "/refund-policy" },
};

export default function RefundPolicyPage() {
  return (
    <LegalLayout
      title="Refund & Cancellation Policy"
      lastUpdated="December 10, 2026"
      intro={`This policy explains cancellations and refunds for the booking confirmation fee, for payments made to businesses, and for Calvy plans. In short: Calvy does not issue refunds. The ₹10 fee and Calvy plan fees are non-refundable, and payments to a business are governed by that business. Calvy is operated by ${CONTACT.legalName}.`}
    >
      <h2>1. Booking Confirmation Fee (₹10)</h2>
      <p>On the Free plan in India, a customer pays a ₹10 booking confirmation fee when booking online. The fee is paid to Calvy and is <strong>non-refundable</strong>.</p>
      <p>If the booking is cancelled, including a last-minute cancellation, or is not attended, the fee is not refunded. The confirmation stays valid: the customer can rebook <strong>once</strong> with the same business without paying the fee again.</p>

      <h2>2. Service Fees</h2>
      <p>Service fees are paid at the venue, or online directly to the business through the business&apos;s own payment gateway. <strong>Calvy does not collect or hold service fees.</strong></p>

      <h2>3. Refunds of Service Fees</h2>
      <p>Refunds of service fees are handled by the business, through its payment gateway or in person, according to the business&apos;s own cancellation and refund policy. Calvy is not a party to the sale between a business and its customer. If you are a customer and want a refund, please contact the business you booked with.</p>

      <h2>4. Refund Timeline</h2>
      <p>Calvy does not issue refunds, so there is no Calvy refund timeline. If a business refunds you, the timing depends on that business and its payment gateway, and on your bank, card issuer or UPI app.</p>

      <h2>5. Calvy Subscriptions: Cancellation</h2>
      <p>Calvy subscriptions are billed by Calvy. You can cancel at any time. When you cancel:</p>
      <ul>
        <li>your access continues until the end of the current billing period;</li>
        <li>you will not be charged again after cancellation;</li>
        <li>your account moves to the free plan when the paid period ends, and nothing is deleted.</li>
      </ul>

      <p>When you upgrade in the middle of a billing period, the unused part of your current plan is credited against the new plan at once, so you are not charged twice for the same days. The credit is shown at checkout and on your invoice.</p>

      <h2>6. Calvy Subscriptions: No Refunds</h2>
      <p>Calvy plan fees are billed in advance and are <strong>non-refundable</strong>. You can cancel at any time and keep access until the end of the period you have paid for; we do not refund partial billing periods or unused time, except where the law requires it.</p>

      <h2>7. Refunds From a Business</h2>
      <p>For a refund of a service fee or any other payment made to a business, contact the business first. It is governed by that business&apos;s own policy, and the refund is made by the business through its own payment gateway or in person. Calvy is not a party to that payment and cannot refund it.</p>

      <h2>8. Changes to This Policy</h2>
      <p>We may update this policy from time to time. The &ldquo;Last updated&rdquo; date above shows the latest revision.</p>

      <h2>9. Contact Us</h2>
      <p>Questions about refunds or cancellations? Write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>, call <a href={CONTACT.phoneHref}>{CONTACT.phone}</a> or use the <Link href="/contact">Contact page</Link>.</p>
    </LegalLayout>
  );
}
