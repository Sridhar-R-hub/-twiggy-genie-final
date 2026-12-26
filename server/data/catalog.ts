import fs from 'fs';
import path from 'path';
import { AllergenId, Diet, Dish, Restaurant, VegType } from '../types.ts';

export const CITY_CENTERS: Record<string, { lat: number; lon: number; weather: string; temp_c: number }> = {
  Bengaluru: { lat: 12.9716, lon: 77.5946, weather: 'Light drizzle', temp_c: 22 },
  Mumbai: { lat: 19.076, lon: 72.8777, weather: 'Humid breeze', temp_c: 29 },
  Delhi: { lat: 28.6139, lon: 77.209, weather: 'Cool evening', temp_c: 15 },
  Hyderabad: { lat: 17.385, lon: 78.4867, weather: 'Clear night', temp_c: 24 },
  Chennai: { lat: 13.0827, lon: 80.2707, weather: 'Warm coastal', temp_c: 30 },
  Pune: { lat: 18.5204, lon: 73.8567, weather: 'Pleasant breeze', temp_c: 21 },
};

export const SUPPORTED_CITIES = Object.keys(CITY_CENTERS);

const IMG_HERO = '/src/assets/images/hero_indian_spread_1798187439152.jpg';
const IMG_NORTH = '/src/assets/images/dish_north_indian_1798187437620.jpg';
const IMG_SOUTH = '/src/assets/images/dish_south_indian_1798187449413.jpg';
const IMG_BIRYANI = '/src/assets/images/dish_hyderabadi_biryani_1798187438820.jpg';

function imageForCuisine(cuisine: string): string {
  const c = cuisine.toLowerCase();
  if (c.includes('biryani')) return IMG_BIRYANI;
  if (c.includes('south') || c.includes('street') || c.includes('chaat')) return IMG_SOUTH;
  if (c.includes('north') || c.includes('chinese')) return IMG_NORTH;
  return IMG_HERO;
}

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: AllergenId[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface OfficialIntent {
  id: number;
  profile: {
    diet: Diet;
    allergens: AllergenId[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, unknown>;
}

const officialDir = path.resolve(process.cwd(), 'server', 'data', 'official');
const rawRestaurants = JSON.parse(fs.readFileSync(path.join(officialDir, 'restaurants.json'), 'utf8')) as RawRestaurant[];
const rawDishes = JSON.parse(fs.readFileSync(path.join(officialDir, 'dishes.json'), 'utf8')) as RawDish[];

export const OFFICIAL_INTENTS: OfficialIntent[] = JSON.parse(
  fs.readFileSync(path.join(officialDir, 'intents.json'), 'utf8')
) as OfficialIntent[];

export const RESTAURANTS: Restaurant[] = rawRestaurants.map((r) => ({
  id: r.id,
  name: r.name,
  city: r.city,
  cuisine: r.cuisine,
  latitude: r.lat,
  longitude: r.lng,
  rating: r.rating,
  open_hours: r.open_hours,
  is_open: r.is_open,
  price_band: Math.min(4, Math.max(1, Math.round(r.price_band))) as 1 | 2 | 3 | 4,
  raw_description: r.description,
  image_url: imageForCuisine(r.cuisine),
}));

const restaurantCuisineMap = new Map<string, string>(rawRestaurants.map((r) => [r.id, r.cuisine]));

export const DISHES: Dish[] = rawDishes.map((d) => ({
  id: d.id,
  restaurant_id: d.restaurant_id,
  name: d.name,
  veg_type: d.veg_type,
  jain_friendly: Boolean(d.jain_friendly),
  spice_level: d.spice_level,
  price_paise: Math.round(d.price * 100),
  prep_minutes: d.prep_minutes,
  rating: d.rating,
  allergen_metadata_status: Array.isArray(d.allergens) ? 'known' : 'unknown',
  allergens: Array.isArray(d.allergens) ? d.allergens : [],
  description: `${d.veg_type === 'veg' ? 'Vegetarian' : d.veg_type === 'egg' ? 'Eggetarian' : 'Non-veg'}${d.jain_friendly ? ', Jain-friendly' : ''} · spice ${d.spice_level}/5.`,
  category: restaurantCuisineMap.get(d.restaurant_id) ?? 'Main',
}));
