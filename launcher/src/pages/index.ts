// Register launcher pages here. Add a line to add a page, delete one to remove it.
import { Home as HomeIcon, Box, Camera, Trophy, Users, Settings as SettingsIcon, Info } from "lucide-react";
import { registerPage } from "../core/registry";
import { Home } from "./Home";
import { Instances } from "./Instances";
import { Screenshots } from "./Screenshots";
import { Achievements } from "./Achievements";
import { Friends } from "./Friends";
import { Settings } from "./Settings";
import { About } from "./About";

registerPage({ id: "home", label: "nav.home", icon: HomeIcon, order: 10, component: Home });
registerPage({ id: "instances", label: "nav.instances", icon: Box, order: 20, component: Instances });
registerPage({ id: "screenshots", label: "nav.screenshots", icon: Camera, order: 25, component: Screenshots });
registerPage({ id: "achievements", label: "nav.achievements", icon: Trophy, order: 28, component: Achievements });
registerPage({ id: "friends", label: "nav.friends", icon: Users, order: 29, component: Friends });
registerPage({ id: "settings", label: "nav.settings", icon: SettingsIcon, order: 30, component: Settings });
registerPage({ id: "about", label: "nav.about", icon: Info, order: 40, component: About });
