import {
  Anchor, Axe, Bomb, Box, Castle, Compass, Cpu, Crown, Flame, Gamepad2, Gem, Ghost, Hammer, Heart,
  Leaf, Mountain, Rocket, Shield, Skull, Star, Sword, Swords, Trees, Zap, type LucideIcon,
  Apple, Bed, Bird, Bone, Book, Bug, Cat, Cloud, Coffee, Coins, Cookie, Dog, Droplet, Eye, Feather, Fish, Flag, Flower2, Gift,
  Globe, Key, Landmark, Lightbulb, Magnet, Map as MapIcon, Moon, Music, Palette, Plane, Snowflake, Sun, Sprout, Target, Tent, Umbrella, Wrench,
} from "lucide-react";

/** Built-in instance icons. Add an entry to add an icon; the id is what gets saved. */
export const INSTANCE_ICONS: { id: string; icon: LucideIcon }[] = [
  { id: "cube", icon: Box }, { id: "sword", icon: Sword }, { id: "swords", icon: Swords }, { id: "axe", icon: Axe },
  { id: "shield", icon: Shield }, { id: "hammer", icon: Hammer }, { id: "bomb", icon: Bomb }, { id: "skull", icon: Skull },
  { id: "flame", icon: Flame }, { id: "zap", icon: Zap }, { id: "gem", icon: Gem }, { id: "crown", icon: Crown },
  { id: "leaf", icon: Leaf }, { id: "trees", icon: Trees }, { id: "mountain", icon: Mountain }, { id: "compass", icon: Compass },
  { id: "castle", icon: Castle }, { id: "anchor", icon: Anchor }, { id: "rocket", icon: Rocket }, { id: "ghost", icon: Ghost },
  { id: "heart", icon: Heart }, { id: "star", icon: Star }, { id: "cpu", icon: Cpu }, { id: "gamepad", icon: Gamepad2 },
  { id: "apple", icon: Apple }, { id: "bed", icon: Bed }, { id: "bird", icon: Bird }, { id: "bone", icon: Bone },
  { id: "book", icon: Book }, { id: "bug", icon: Bug }, { id: "cat", icon: Cat }, { id: "cloud", icon: Cloud },
  { id: "coffee", icon: Coffee }, { id: "coins", icon: Coins }, { id: "cookie", icon: Cookie }, { id: "dog", icon: Dog },
  { id: "droplet", icon: Droplet }, { id: "eye", icon: Eye }, { id: "feather", icon: Feather }, { id: "fish", icon: Fish },
  { id: "flag", icon: Flag }, { id: "flower", icon: Flower2 }, { id: "gift", icon: Gift }, { id: "globe", icon: Globe },
  { id: "key", icon: Key }, { id: "landmark", icon: Landmark }, { id: "bulb", icon: Lightbulb }, { id: "magnet", icon: Magnet },
  { id: "map", icon: MapIcon }, { id: "moon", icon: Moon }, { id: "music", icon: Music }, { id: "palette", icon: Palette },
  { id: "plane", icon: Plane }, { id: "snowflake", icon: Snowflake }, { id: "sun", icon: Sun }, { id: "sprout", icon: Sprout },
  { id: "target", icon: Target }, { id: "tent", icon: Tent }, { id: "umbrella", icon: Umbrella }, { id: "wrench", icon: Wrench },
];

export const iconById = (id: string | null): LucideIcon =>
  INSTANCE_ICONS.find((i) => i.id === id)?.icon ?? Box;
