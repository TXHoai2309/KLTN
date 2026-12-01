/** Owner-approved Simplified MVP. Culture UI restored by the owner on 2026-12-01; this single flag turns it off again;
 * API/model/data and RAG knowledge remain independent of this presentation flag.
 */
export const mvpFeatures: Readonly<{ culture: boolean; ticketPrice: boolean }> =
  {
    culture: true,
    ticketPrice: false,
  };
