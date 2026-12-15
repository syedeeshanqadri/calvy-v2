// Reception home view model (pure): searching the waiting rooms and the line under each token.
import type { QueueRow, ReceptionCard } from "@/lib/queueDb";

export interface SearchHit { cardIndex: number; row: QueueRow; where: "cabin" | "waiting" }

const digits = (v: string) => v.replace(/\D/g, "");

/** Match by patient name, phone (any formatting) or token number ("12" or "#12"). An empty query matches nothing. */
export function searchCards(cards: Pick<ReceptionCard, "serving" | "waiting">[], query: string): SearchHit[] {
  const q = query.trim().toLowerCase().replace(/^#/, "");
  if (!q) return [];
  const qd = digits(q);
  const hits: SearchHit[] = [];
  cards.forEach((c, cardIndex) => {
    const rows: [QueueRow, "cabin" | "waiting"][] = [...(c.serving ? [[c.serving, "cabin"] as [QueueRow, "cabin"]] : []), ...c.waiting.map((r) => [r, "waiting"] as [QueueRow, "waiting"])];
    for (const [row, where] of rows) {
      const nameHit = row.clientName.toLowerCase().includes(q);
      const phoneHit = qd.length >= 3 && digits(row.clientPhone ?? "").includes(qd);
      const tokenHit = /^\d+$/.test(q) && String(row.tokenNumber) === q;
      if (nameHit || phoneHit || tokenHit) hits.push({ cardIndex, row, where });
    }
  });
  return hits;
}

/** "Dr A, Morning 09:00 to 13:00" */
export function cardTitle(c: Pick<ReceptionCard, "session">): string {
  const { staffName, name, startTime, endTime } = c.session;
  return `${staffName ? `${staffName}, ` : ""}${name} ${startTime} to ${endTime}`;
}
