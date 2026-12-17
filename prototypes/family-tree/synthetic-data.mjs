function portrait(background, shirt) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="${background}"/><circle cx="40" cy="30" r="15" fill="#f3d9c7"/><path d="M17 75c1-21 11-29 23-29s22 8 23 29" fill="${shirt}"/><path d="M25 29c0-14 8-20 16-20 9 0 15 7 14 19-4-1-8-4-11-8-5 5-11 8-19 9" fill="#51443e"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const blue = portrait("#dceef4", "#567e91");
const rose = portrait("#f5e1ea", "#ad7991");

export const syntheticFamily = {
  people: [
    { id: "p01", name: "Arthur Willow", birthYear: "1932", deathYear: "2011", photo: blue, tone: "blue" },
    { id: "p02", name: "Mira Willow", birthYear: "1935", photo: rose, tone: "rose" },
    { id: "p03", name: "Theo Arden", birthYear: "1930", deathYear: "2008", photo: blue, tone: "blue" },
    { id: "p04", name: "Nora Arden", birthYear: "1937", photo: rose, tone: "rose" },
    { id: "p05", name: "Elliot Willow", birthYear: "1958", photo: blue, tone: "blue" },
    { id: "p06", name: "Elena Arden", birthYear: "1960", photo: rose, tone: "rose" },
    { id: "p07", name: "Sophie Willow", birthYear: "1963", photo: rose, tone: "rose" },
    { id: "p08", name: "Miles Arden", birthYear: "1965", photo: blue, tone: "blue" },
    { id: "p09", name: "Avery Willow", birthYear: "1986", photo: blue, tone: "blue" },
    { id: "p10", name: "Rowan Lake", birthYear: "1987", photo: rose, tone: "rose" },
    { id: "p11", name: "Casey Willow", birthYear: "1990", photo: rose, tone: "rose" },
    { id: "p12", name: "Morgan Reed", birthYear: "1989", photo: blue, tone: "blue" },
    { id: "p13", name: "Jamie Willow", birthYear: "2012", photo: blue, tone: "blue" },
    { id: "p14", name: "Quinn Willow", birthYear: "2015", photo: rose, tone: "rose" },
    { id: "p15", name: "Taylor Reed", birthYear: "2018", photo: rose, tone: "rose" },
    { id: "p16", name: "Jordan Grove", birthYear: "1991", photo: rose, tone: "rose" },
    { id: "p17", name: "Robin Willow", birthYear: "2020", photo: blue, tone: "blue" },
  ],
  families: [
    { id: "f01", partnerIds: ["p01", "p02"], childIds: ["p05", "p07"] },
    { id: "f02", partnerIds: ["p03", "p04"], childIds: ["p06", "p08"] },
    { id: "f03", partnerIds: ["p05", "p06"], childIds: ["p09", "p11"] },
    { id: "f04", partnerIds: ["p09", "p10"], childIds: ["p13", "p14"] },
    { id: "f05", partnerIds: ["p11", "p12"], childIds: ["p15"] },
    { id: "f06", partnerIds: ["p09", "p16"], childIds: ["p17"] },
  ],
};
