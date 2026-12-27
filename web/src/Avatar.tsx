const hue = (name: string) => [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);

/** A fan's initials on a colour that always goes with their name. */
export function Avatar({ name, large }: { name: string; large?: boolean }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase();
  return (
    <span className={large ? "avatar is-large" : "avatar"} aria-hidden="true" style={{ background: `hsl(${hue(name)} 45% 32%)` }}>
      {initials}
    </span>
  );
}
