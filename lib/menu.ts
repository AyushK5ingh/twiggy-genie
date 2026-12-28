import type { User } from './auth';
import { getMenu, savedForCart, viewCart, type Ctx } from './commerce';
import { untrackedAllergens } from './domain';
import { AppError } from './errors';
import { kindOf, type Kind } from './home';

/** What goes next to a meal, on the menus we have. Anything else that is not sweet is a meal. */
const SIDES = /idli|vada|puri|dabeli|sprouts|salad|jeera|manchurian|chilli paneer|fish fry/i;
const COURSES = ['Meals', 'Sides and snacks', 'Sweets'] as const;
/** "Veg Thali (Coastal) (Large)" is the large size of "Veg Thali (Coastal)". */
const SIZE = / \((Regular|Large|Special|Combo)\)$/;

export type MenuDish = {
  dish_id: string; name: string; price: number; veg_type: string; spice_level: number; rating: number;
  /** The dish without its size, so that the sizes can stand together. */
  dish: string; size: string | null; kind: Kind; course: (typeof COURSES)[number];
};

/** Meals first, then sides, then sweets. The best rated dish comes first, with all its sizes right behind it. */
function arrange(dishes: MenuDish[]) {
  const best = new Map<string, number>();
  for (const d of dishes) best.set(d.dish, Math.max(best.get(d.dish) ?? 0, d.rating));
  return dishes.sort((a, b) => COURSES.indexOf(a.course) - COURSES.indexOf(b.course) || best.get(b.dish)! - best.get(a.dish)!
    || a.dish.localeCompare(b.dish) || b.rating - a.rating || a.price - b.price || a.dish_id.localeCompare(b.dish_id));
}

/** The dishes of a restaurant that may go into this cart, for the user and for a friend in a group order. add_to_cart decides by the same limits. */
export async function safeMenu(ctx: Ctx, restaurantId: string) {
  const { restaurant, dishes, applied_limits } = await getMenu(ctx, restaurantId);
  const safe = dishes.filter((d) => d.safe_for_you).map((d): MenuDish => {
    const kind = kindOf(d.name);
    return {
      dish_id: d.dish_id, name: d.name, price: d.price, veg_type: d.veg_type, spice_level: d.spice_level, rating: d.rating,
      dish: d.name.replace(SIZE, ''), size: d.name.match(SIZE)?.[1] ?? null, kind, course: COURSES[kind === 'sweet' ? 2 : SIDES.test(d.name) ? 1 : 0],
    };
  });
  return { restaurant, dishes: arrange(safe), hidden: dishes.length - safe.length, limits: applied_limits };
}

/** The menu behind this user's cart. `place` counts only while the cart is empty, because one order comes from one restaurant. */
export async function cartMenu(user: User, place?: string | null) {
  const cart = await viewCart({ user });
  const id = cart.restaurant?.restaurant_id ?? place;
  if (!id) throw new AppError('NO_RESTAURANT', 'Your cart is empty. Ask Genie for a dish first, then you can see the menu of its restaurant.', 409);
  const [{ restaurant: r, dishes, hidden, limits }, said] = await Promise.all([safeMenu({ user }, id), savedForCart(user.id)]);
  return {
    restaurant: { restaurant_id: r.restaurant_id, name: r.name, cuisine: r.cuisine, rating: r.rating },
    /** Why nothing can be added right now. */
    stopped: !r.is_open ? `${r.name} is closed right now, so you can’t add dishes.` : !r.delivers_to_you ? `${r.name} doesn’t deliver to ${user.city}, so you can’t add dishes.` : null,
    dishes, hidden,
    /** "Dinner under ₹600" counts before the budget in the profile. */
    budget: said?.budget ? { amount: said.budget, name: `your ₹${said.budget.toLocaleString('en-IN')}` } : user.budget ? { amount: user.budget, name: 'budget' } : null,
    checked: { ...limits, budget: null, unlabelled: untrackedAllergens(limits.allergens), friends: Boolean(user.group_allergens?.some((a) => !user.allergens.includes(a))) },
    cart,
  };
}

export type CartMenu = Awaited<ReturnType<typeof cartMenu>>;
