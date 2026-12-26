// Only the countries that play are listed, and each flag stays its own small file, loaded when it is shown.
const FILES = import.meta.glob<string>(
  "../../../node_modules/flag-icons/flags/4x3/{ae,af,ar,at,au,bd,be,bg,bh,bm,br,bs,bt,bw,bz,ca,ch,ci,ck,cl,cm,cn,cr,cy,cz,de,dk,ee,es,fi,fj,fk,fr,gb-eng,gb-sct,gg,gh,gi,gm,gr,hk,hr,hu,id,il,im,in,it,je,jp,ke,kh,kr,kw,ky,lk,ls,lu,ml,mm,mn,mt,mv,mw,mx,my,mz,na,ng,nl,no,np,nz,om,pa,pe,pg,ph,pk,pt,qa,ro,rs,rw,sa,sc,se,sg,sh,si,sl,sr,sz,th,tr,tz,ug,us,uz,vu,ws,za,zm,zw}.svg",
  { eager: true, query: "?no-inline", import: "default" },
);
const url = (code: string) => FILES[`../../../node_modules/flag-icons/flags/4x3/${code}.svg`];

const CODES: Record<string, string> = {
  Argentina: "ar", Australia: "au", Austria: "at", Bahamas: "bs", Bahrain: "bh", Bangladesh: "bd", Belgium: "be", Belize: "bz", Bermuda: "bm", Bhutan: "bt",
  Botswana: "bw", Brazil: "br", Bulgaria: "bg", Cambodia: "kh", Cameroon: "cm", Canada: "ca", "Cayman Islands": "ky", Chile: "cl", China: "cn", "Cook Islands": "ck",
  "Costa Rica": "cr", Croatia: "hr", Cyprus: "cy", "Czech Republic": "cz", Denmark: "dk", England: "gb-eng", Estonia: "ee", Eswatini: "sz", "Falkland Islands": "fk",
  Fiji: "fj", Finland: "fi", France: "fr", Gambia: "gm", Germany: "de", Ghana: "gh", Gibraltar: "gi", Greece: "gr", Guernsey: "gg", "Hong Kong": "hk", Hungary: "hu",
  India: "in", Indonesia: "id", "Isle of Man": "im", Israel: "il", Italy: "it", "Ivory Coast": "ci", Japan: "jp", Jersey: "je", Kenya: "ke", Kuwait: "kw", Lesotho: "ls",
  Luxembourg: "lu", Malawi: "mw", Malaysia: "my", Maldives: "mv", Mali: "ml", Malta: "mt", Mexico: "mx", Mongolia: "mn", Mozambique: "mz", Myanmar: "mm", Namibia: "na",
  Nepal: "np", Netherlands: "nl", "New Zealand": "nz", Nigeria: "ng", Norway: "no", Oman: "om", Pakistan: "pk", Panama: "pa", "Papua New Guinea": "pg", Peru: "pe",
  Philippines: "ph", Portugal: "pt", Qatar: "qa", Romania: "ro", Rwanda: "rw", Samoa: "ws", "Saudi Arabia": "sa", Scotland: "gb-sct", Serbia: "rs", Seychelles: "sc",
  "Sierra Leone": "sl", Singapore: "sg", Slovenia: "si", "South Africa": "za", "South Korea": "kr", Spain: "es", "Sri Lanka": "lk", "St Helena": "sh", Suriname: "sr",
  Sweden: "se", Switzerland: "ch", Tanzania: "tz", Thailand: "th", Turkey: "tr", Uganda: "ug", "United Arab Emirates": "ae", "United States of America": "us",
  Uzbekistan: "uz", Vanuatu: "vu", Zambia: "zm", Zimbabwe: "zw", Afghanistan: "af",
};

const initials = (name: string) => {
  const words = name.replace(/[^\p{L} ]/gu, "").split(/\s+/).filter((w) => /^\p{Lu}/u.test(w));
  return words.length > 1 ? words.map((w) => w[0]).join("").slice(0, 3) : name.slice(0, 3).toUpperCase();
};
const hue = (name: string) => [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);

/**
 * A country's flag, or initials on a colour of the team's own.
 * West Indies and Ireland play for more than one country, so no single flag is theirs. Club logos are trademarks.
 */
export function Flag({ team, international, large }: { team: string; international: boolean; large?: boolean }) {
  const src = international && CODES[team] ? url(CODES[team]) : undefined;
  const className = large ? "flag is-large" : "flag";
  if (src) return <img className={className} src={src} alt="" loading="lazy" width="32" height="24" />;
  return (
    <span className={className} aria-hidden="true" style={{ background: `hsl(${hue(team)} 45% 30%)` }}>
      {initials(team)}
    </span>
  );
}
