import type { Instance } from "../core/api";
import { iconById } from "../core/instanceIcons";

export function InstanceIcon({ instance, size = 48 }: { instance: Pick<Instance, "icon" | "iconData">; size?: number }) {
  const Icon = iconById(instance.icon);
  return (
    <span className="inst-icon" style={{ width: size, height: size }}>
      {instance.iconData ? <img src={instance.iconData} alt="" /> : <Icon size={Math.round(size * 0.5)} />}
    </span>
  );
}
