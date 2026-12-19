[out:json][timeout:180];
(
  way["building"](28.586,-81.209,28.616,-81.186);
  relation["building"](28.586,-81.209,28.616,-81.186);
  way["highway"](28.586,-81.209,28.616,-81.186);
  way["landuse"~"grass|meadow|forest|recreation_ground|village_green|basin|reservoir"](28.586,-81.209,28.616,-81.186);
  way["leisure"~"park|garden|pitch|track|stadium|playground"](28.586,-81.209,28.616,-81.186);
  relation["leisure"~"park|garden|stadium"](28.586,-81.209,28.616,-81.186);
  way["natural"~"wood|scrub|water|grassland|sand|wetland|tree_row"](28.586,-81.209,28.616,-81.186);
  relation["natural"~"wood|water|wetland"](28.586,-81.209,28.616,-81.186);
  way["amenity"~"parking|university|college"](28.586,-81.209,28.616,-81.186);
  relation["amenity"~"university|college"](28.586,-81.209,28.616,-81.186);
  node["natural"="tree"](28.586,-81.209,28.616,-81.186);
  node["name"]["amenity"](28.586,-81.209,28.616,-81.186);
);
out body;
>;
out skel qt;
