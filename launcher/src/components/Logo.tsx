import logoDark from "../assets/logo-mark.png";
import logoLight from "../assets/logo-mark-light.png";
import { BRAND } from "../core/brand";

/** The Seraph wings. Two artworks: glowing white for the dark theme, solid violet for the light theme (see styles). */
export function Logo({ height = 40, className = "" }: { height?: number; className?: string }) {
  const alt = `${BRAND.name} logo`;
  return (
    <>
      <img className={`logo-img logo-dark ${className}`} src={logoDark} alt={alt} style={{ height }} draggable={false} />
      <img className={`logo-img logo-light ${className}`} src={logoLight} alt={alt} style={{ height }} draggable={false} />
    </>
  );
}
