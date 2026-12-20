# packages/web-ui/src/components/shared/SurfaceList/

## Responsibility

A thin layout container that renders its children with vertical dividers between them. Used to wrap row children for settings lists, server lists, and other row-based UIs.

## Design

- **`SurfaceList`** — `React.memo` component (`SurfaceListProps`). ~16 lines.
- **Props**:
  - `children: ReactNode` — list items (rows).
  - `className?: string` — additional CSS classes.
- **Styling** — applies `divide-y divide-border` to automatically add horizontal dividers between children.
- **No internal state or callbacks** — pure layout wrapper.

## Flow

1. Parent passes row children.
2. `SurfaceList` renders a `<div>` with `divide-y` utility; CSS handles border rendering between items.

## Integration

- **`@taurent/shared`** — `cn`.
- **Used by** — settings panels, server management lists, filter lists, and any UI needing a divided row layout.
- **Exported from `index.ts`**: `SurfaceList`, `SurfaceListProps`.
