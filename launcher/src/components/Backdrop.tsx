/** The soft animated background behind the whole app: three slow violet glows on the theme's base color.
    Pure CSS (transforms only), so it is cheap. It drifts on Home and rests everywhere else. */
export function Backdrop({ playing }: { playing: boolean }) {
  return (
    <div className="backdrop" aria-hidden="true" data-active={playing ? "on" : "off"}>
      <div className="orb orb-a" />
      <div className="orb orb-b" />
      <div className="orb orb-c" />
      <div className="backdrop-fade" />
    </div>
  );
}
