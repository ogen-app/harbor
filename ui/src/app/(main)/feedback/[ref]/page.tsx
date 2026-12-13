import { ItemView } from "@/components/feedback/item/ItemView";

// One feedback item, by FB-<number> or id. A static export needs its params
// up front and items are runtime data, so this emits one placeholder shell;
// ItemView reads the real ref from the URL, and the Go server serves this
// shell for every /feedback/<ref> (see src/server/static.go). Keep the
// sentinel in sync with that file.
export function generateStaticParams() {
  return [{ ref: "_" }];
}

export default function FeedbackItemPage() {
  return <ItemView />;
}
