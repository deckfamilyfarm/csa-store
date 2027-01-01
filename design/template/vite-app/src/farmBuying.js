export const FARM_URL = "https://www.deckfamilyfarm.com";
export const JOIN_URL = "https://subscribe.deckfamilyfarm.com/";
export const GUEST_SHOP_URL = "https://fullfarmcsa.deckfamilyfarm.com/guest";
export const DELIVERY_PATH = "/delivery";

export const homePage = {
  title: "Deck Family Farm | Farm Food & Full Farm Membership in Oregon",
  description: "Shop farm-raised meats, eggs, dairy and local groceries through Full Farm. Join or shop as a guest for Oregon home delivery and pickup.",
  heading: "Feeding our community since 2004",
  mission: "We farm sustainably and responsibly, with respect for the people, animals and land that support our community.",
  shoppingHeading: "Shop Full Farm",
  intro: "Shop farm-raised meats, eggs, dairy and other groceries from Deck Family Farm and our local producers and farm partners.",
  membership: "Full Farm is our year-round, direct-purchase membership. Get grocery credit each month, choose what goes in each order and carry unused credit forward. You can also shop as a guest."
};

export const membershipPage = {
  title: "Join Full Farm | Deck Family Farm",
  description: "Join Deck Family Farm’s year-round CSA for monthly grocery credit. Choose your farm food, roll over unused credit and pick home delivery or pickup where available.",
  heading: "Join Full Farm",
  definition: "Full Farm is Deck Family Farm’s community-supported agriculture (CSA) program."
};

export const deliveryPage = {
  title: "Oregon Farm Food Delivery & Pickup | Deck Family Farm",
  description: "See Full Farm home-delivery routes, pickup sites, order deadlines and fees for Portland, Corvallis, Junction City, Salem and Eugene, Oregon.",
  heading: "Delivery & Pickup",
  intro: "Order farm-raised meats, eggs and local groceries online through Full Farm. Members and guests can choose a pickup site or check whether their address qualifies for home delivery."
};

export const pickupFee = "Pickup is free.";
export const homeDeliveryFee = "Standard home delivery is $20 and free for orders over $125. The Harvester membership includes half-price home delivery.";
export const confirmAtCheckout = "Check the store for the available dates, current fees and final order cutoff before placing an order. Pickup and market hours may change on holidays or in the off-season.";

export const deliveryCities = [
  {
    slug: "portland",
    name: "Portland",
    title: "Portland Farm Food Pickup | Deck Family Farm",
    description: "Order pasture-raised meats, eggs and local groceries for Saturday pickup at Portland neighborhood drop sites or the PSU and Hollywood farmers markets.",
    intro: "Pick up your Full Farm order on Saturday at a Portland neighborhood drop site or participating farmers market. Guest orders are welcome.",
    service: "Saturday pickup. Use the address checker to see the options for your address.",
    pickup: [
      "PSU Farmers Market, 1803 SW Park Ave., Saturdays 8:30 a.m.–2 p.m.",
      "Hollywood Farmers Market, 4420 NE Hancock St., on listed Saturdays. Confirm dates and hours in the store.",
      "Saturday neighborhood drop sites include Cully, Irvington, St. Johns and Woodstock. There is also a Beaverton pickup."
    ],
    cutoff: "For Saturday pickup, order Monday through Wednesday. The regular cutoff is Wednesday at 11:59 p.m. Pacific.",
    shop: "Browse pasture-raised beef and pork, eggs and seasonal produce for pickup with your market or neighborhood stop."
  },
  {
    slug: "corvallis",
    name: "Corvallis",
    title: "Corvallis Farm Food Delivery & Pickup | Deck Family Farm",
    description: "Get farm-raised meats, eggs and local groceries delivered on Saturdays to eligible Corvallis addresses, or pick up your order locally for free.",
    intro: "Choose Saturday home delivery for eligible Corvallis addresses or collect your order at the southwest Corvallis drop site.",
    homeDelivery: true,
    service: "Saturday home delivery for eligible addresses and free Saturday pickup.",
    pickup: ["Corvallis drop site on SW Hawkeye Ave., Saturdays 9 a.m.–1 p.m. The store gives pickup details."],
    cutoff: "For Saturday delivery or pickup, order Monday through Wednesday. The regular cutoff is Wednesday at 11:59 p.m. Pacific.",
    shop: "Build a grocery order with farm-raised chicken, eggs, seasonal produce and pantry staples from our local farm partners."
  },
  {
    slug: "junction-city",
    name: "Junction City",
    title: "Junction City Farm Food Delivery & Farm Pickup | Deck Family Farm",
    description: "Order farm-raised meats, eggs and local groceries for pickup at Deck Family Farm on Tuesday or Friday, or Tuesday home delivery where available.",
    intro: "Pick up your order at Deck Family Farm on High Pass Road or check your Junction City address for Tuesday home delivery.",
    homeDelivery: true,
    service: "Tuesday home delivery for eligible addresses and free Tuesday or Friday farm pickup.",
    pickup: ["Deck Family Farm, 25362 High Pass Rd., Tuesdays and Fridays 2–7 p.m."],
    cutoff: "For Tuesday delivery or farm pickup, order Thursday through Sunday. The regular cutoff is Sunday at 11:59 p.m. Pacific. For Friday farm pickup, order Monday through Wednesday by 11:59 p.m. Pacific on Wednesday.",
    shop: "Choose cuts of beef or pork, eggs and local groceries online, then pick up at the farm or select delivery if your address qualifies."
  },
  {
    slug: "salem",
    name: "Salem",
    title: "Salem Farm Food Pickup | Deck Family Farm",
    description: "Shop pasture-raised meats, eggs and local groceries online for free Saturday pickup at the Full Farm drop site on D Street NE in Salem.",
    intro: "Order online during the week and collect your groceries at our Salem drop site on Saturday morning. Both members and guests can use the drop site.",
    service: "Saturday pickup. Use the address checker to see the options for your address.",
    pickup: ["Salem drop site on D St. NE, Saturdays 9:30 a.m.–12:30 p.m. The store gives pickup details."],
    cutoff: "For Saturday pickup, order Monday through Wednesday. The regular cutoff is Wednesday at 11:59 p.m. Pacific.",
    shop: "Include farm-raised meats, eggs and seasonal vegetables in a single grocery order for the Saturday pickup."
  },
  {
    slug: "eugene",
    name: "Eugene",
    title: "Eugene Farm Food Delivery & Pickup | Deck Family Farm",
    description: "Shop Deck Family Farm for Tuesday grocery delivery to eligible Eugene and Springfield addresses, Eugene drop-site pickup and Lane County Farmers Market.",
    intro: "Our Tuesday delivery route serves eligible addresses in Eugene and nearby Springfield. Eugene has several Tuesday pickup sites and a Friday option on Quaker Street.",
    homeDelivery: true,
    service: "Tuesday home delivery for eligible addresses and free Tuesday or Friday pickup.",
    pickup: [
      "Tuesday drop sites include W. 11th, Washington, Moon Mountain, Wright Wellness Center and Quaker Street. Quaker Street also offers Friday pickup.",
      "Visit the farm’s booth at the Lane County Farmers Market at 8th and Oak. Use the store’s listed drop sites for online order pickup."
    ],
    cutoff: "For Tuesday delivery or pickup, order Thursday through Sunday. The regular cutoff is Sunday at 11:59 p.m. Pacific. For Friday pickup, order Monday through Wednesday by 11:59 p.m. Pacific on Wednesday.",
    shop: "Shop pasture-raised meats, eggs and seasonal groceries for the Tuesday route or your neighborhood drop site."
  }
];

export function getDeliveryCity(path) {
  return deliveryCities.find(city => `${DELIVERY_PATH}/${city.slug}` === path.replace(/\/$/, ""));
}

export function isDeliveryPath(path) {
  return path.replace(/\/$/, "") === DELIVERY_PATH || Boolean(getDeliveryCity(path));
}

export function updateArchivedFullFarmCopy(copy) {
  return copy
    .replaceAll("the Full Farm CSA (FFCSA)", "Full Farm")
    .replaceAll("Full Farm CSA is our retail member store", "Full Farm is our retail member store");
}

export function isCurrentFarmFeedLabel({ alt }) {
  return !["Feed and diet are completely free of corn.", "Animals are not fed soy or soy-based products."].includes(alt);
}
