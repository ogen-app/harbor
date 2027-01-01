"use client";

import { JourneysPage } from "@/components/journeys/JourneysPage";

// Journeys are automated email sequences, such as the onboarding emails a
// new workspace owner gets: steps with waits and skip rules, each with its
// numbers, and the people in them.
export default function Journeys() {
  return <JourneysPage />;
}
