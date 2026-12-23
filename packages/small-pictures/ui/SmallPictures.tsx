import type { HTMLAttributes, ReactNode } from 'react'
import { Apple, Bike, BookOpen, Bus, CalendarDays, Car, Clock, Cog, Droplet, Factory, House, Landmark, Mail, Milk, Package, PawPrint, Pen, Plane, Shapes, Ship, Shirt, ShoppingBag, Smartphone, Store, Ticket, TrainFront, TreePine, Trophy, Truck, User, Utensils, Volleyball, type LucideIcon } from 'lucide-react'

export type SmallPicture = { type: 'objects'; items: { icon: string; label: string; count?: string; each?: string; result?: string }[]; total?: string; caption?: string }

const OBJECT_ICONS: Record<string, LucideIcon> = { person: User, book: BookOpen, pen: Pen, fruit: Apple, box: Package, car: Car, bus: Bus, truck: Truck, train: TrainFront, plane: Plane, boat: Ship, bike: Bike, house: House, shop: Store, factory: Factory, machine: Cog, ticket: Ticket, bottle: Milk, water: Droplet, clock: Clock, day: CalendarDays, shirt: Shirt, phone: Smartphone, bag: ShoppingBag, animal: PawPrint, tree: TreePine, bank: Landmark, ball: Volleyball, trophy: Trophy, letter: Mail, food: Utensils }
/** A small picture of a thing in the question (names: OBJECT_ICONS in server/icons.mjs). */
export function ObjectIcon({ name }: { name: string }) {
  const own = name === 'chair' ? <path d="M7 3v18M7 13h10v8" /> : name === 'table' ? <path d="M2 8h20M5 8v12M19 8v12M5 12h14" /> : name === 'coin' ? <><circle cx={12} cy={12} r={9} /><path d="M9 8h6M9 11h6M9 8c5 0 5 5.5 0 5.5l4.5 4" /></> : null
  if (own) return <svg aria-hidden viewBox="0 0 24 24" className="size-[26px]" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round">{own}</svg>
  const Icon = OBJECT_ICONS[name] ?? Shapes
  return <Icon aria-hidden className="size-[26px]" strokeWidth={1.3} />
}
/** One small icon for each thing, with "count × each" and its name under it. `part` adds props to a thing (Cly lights and links them); `text` shows LaTeX. */
export function SmallPictures({ picture, part = () => ({}), text = value => value }: { picture: SmallPicture; part?: (id: string, label: string) => HTMLAttributes<HTMLElement>; text?: (value: string) => ReactNode }) {
  return <div className="flex flex-wrap items-stretch justify-center gap-x-3 gap-y-1">
    {picture.items.map((item, i) => <div key={i} className="contents">
      {i && picture.total ? <span aria-hidden className="self-center text-sm text-ink-muted">+</span> : null}
      <div {...part('item:' + i, [item.label, [item.count, item.each].filter(Boolean).join(' × '), item.result].filter(Boolean).join(', '))} className="flex max-w-40 flex-col items-center rounded-lg px-2 py-1 text-center">
        <span className="text-ink"><ObjectIcon name={item.icon} /></span>
        {item.count || item.each ? <span className="mt-0.5 text-sm font-semibold tabular-nums text-ink">{item.count ? text(item.count) : null}{item.count && item.each ? ' × ' : null}{item.each ? text(item.each) : null}</span> : null}
        {item.result ? <span className="text-sm font-semibold tabular-nums text-indigo">{item.count || item.each ? '= ' : null}{text(item.result)}</span> : null}
        <span className="text-xs leading-4 text-ink-2">{item.label}</span>
      </div>
    </div>)}
    {picture.total ? <><span aria-hidden className="self-center text-sm text-ink-muted">=</span><span {...part('total', 'Total: ' + picture.total)} className="self-center rounded-lg bg-indigo-tint px-2 py-1 text-sm font-semibold text-ink">{text(picture.total)}</span></> : null}
  </div>
}
