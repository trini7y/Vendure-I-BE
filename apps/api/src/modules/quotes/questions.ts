/**
 * P4 eligibility questions and P5 application fields, per product (Figma 03 · Steps 5 and 6).
 * Client-safe: the forms render from these. Answers are checked again on the server.
 * Only motor is designed in Figma. Other products get questions only once their P4 and P5 are designed.
 * Motor follows the individual motor questionnaire in "KYC, proposal information and indicative premium
 * requirements" (Nov 2026): vehicle particulars, ownership, previous insurance and the cover chosen.
 */

/**
 * Published motor rates (Leadway and Rex, requirements document 3.1 D). Third-party is fixed per vehicle type, with
 * the property-damage limit Leadway shows; comprehensive is 5% of the insured value. Third-party, fire and theft has
 * no published rate, so the insurer prices it, as it does vehicles used for hire or reward.
 */
export const VEHICLE_TYPES = {
  car: { label: "Private car or SUV", body: "Saloon, SUV or pick-up.", thirdParty: 15_000, damage: 3_000_000 },
  motorcycle: { label: "Motorcycle", body: "Any engine size.", thirdParty: 3_000, damage: 1_000_000 },
  tricycle: { label: "Tricycle (keke)", body: "Three-wheeler.", thirdParty: 5_000, damage: 2_000_000 },
  goods: { label: "Own goods vehicle", body: "Van or pick-up carrying your own goods.", thirdParty: 20_000, damage: 5_000_000 },
  staff_bus: { label: "Staff bus", body: "Carrying your own staff.", thirdParty: 20_000, damage: 3_000_000 },
  truck: { label: "Truck or general cartage", body: "Lorries and haulage.", thirdParty: 100_000, damage: 5_000_000 },
  special: { label: "Special type", body: "Tanker, crane, tractor, forklift or similar.", thirdParty: 20_000, damage: 3_000_000 },
} as const;
export type VehicleType = keyof typeof VEHICLE_TYPES;
/** Older answers (before vehicle types) are private cars. */
export const vehicleOf = (answers: Record<string, string | undefined>) => VEHICLE_TYPES[(answers.vehicle as VehicleType) in VEHICLE_TYPES ? (answers.vehicle as VehicleType) : "car"];
export const COMPREHENSIVE_RATE = 0.05;

export type Choice = { value: string; label: string; body?: string };

export type EligibilityQuestion = {
  id: string;
  label: string;
  hint?: string;
  choices: Choice[];
  // Answers that mean the cover cannot be sold online (P4 · Not eligible online).
  notOnline?: string[];
  // Answers the insurer must look at before pricing (the quote goes to Under review).
  review?: string[];
  layout?: "stack" | "pair";
};

// `when`: the field is asked only while an earlier field has one of these answers (`is`), or none of them (`not`).
type When = { when?: { field: string; is?: string[]; not?: string[] } };

export type Field = When &
  (
    | { id: string; kind: "text"; label: string; hint?: string; placeholder?: string; pattern?: string; error: string; max?: number; optional?: boolean }
    | { id: string; kind: "select"; label: string; hint?: string; options: string[]; error: string }
    | { id: string; kind: "number"; label: string; hint?: string; min: number; max: number; error: string }
    | { id: string; kind: "money"; label: string; hint?: string; min: number; max: number; error: string; optional?: boolean }
    | { id: string; kind: "date"; label: string; hint?: string; error: string; startDate?: boolean; future?: boolean; optional?: boolean }
    | { id: string; kind: "choice"; label: string; hint?: string; choices: Choice[]; error: string }
    // Several answers at once, saved as their values joined by "|". `when` matches any of them.
    | { id: string; kind: "multi"; label: string; hint?: string; choices: Choice[]; error: string; optional?: boolean }
    // An uploaded file, saved as "name (size)". `template` links a file to fill in first.
    | { id: string; kind: "file"; label: string; hint?: string; accept: string; maxMb: number; error: string; template?: { href: string; label: string } }
  );

/** Whether a field is asked, given the answers so far. */
/** Whether a field is asked, given the answers so far (P4 answers included: business premises, say). */
export function fieldShown(f: Field, answers: Record<string, string | undefined>) {
  if (!f.when) return true;
  const raw = answers[f.when.field] ?? "";
  const vs = raw.includes("|") ? raw.split("|") : [raw];
  return f.when.is ? vs.some((v) => f.when!.is!.includes(v)) : !vs.some((v) => (f.when!.not ?? []).includes(v));
}

/** Cover bought in the company's name: group life, and property for business premises. Checkout asks for company KYC. */
export const companyCover = (productId: string, eligibility: Record<string, string> | null | undefined) =>
  productId === "group-life" || (productId === "property" && eligibility?.type === "commercial");

export type Section = { title: string; fields: Field[] };

export type QuestionSet = {
  // P4 heading and intro ("A few questions about your car").
  eligibility: { title: string; intro: string; why: string[]; questions: EligibilityQuestion[] };
  // P5 heading ("Your car and driver").
  application: { title: string; intro: string; why: string[]; sections: Section[] };
};

const startSection: Section = {
  title: "When should cover start?",
  fields: [
    {
      id: "start",
      kind: "date",
      label: "Start date",
      hint: "Cover starts only after the insurer confirms. The earliest is 2 days from today.",
      error: "Choose a start date at least 2 days from today and within 60 days.",
      startDate: true,
    },
  ],
};

export const questionSets: Record<string, QuestionSet> = {
  motor: {
    eligibility: {
      title: "A few questions about your vehicle",
      intro: "Four quick checks to see if this cover fits. Your price comes next.",
      why: [
        "{insurer} covers one vehicle registered in Nigeria per application online, from motorcycles to trucks.",
        "If your answers do not fit, we show you who can help instead. Nothing is charged.",
      ],
      questions: [
        {
          id: "use",
          label: "How is the vehicle mostly used?",
          choices: [
            { value: "private", label: "Private use", body: "Personal trips and commuting" },
            { value: "business", label: "Your own business", body: "Carrying your own goods or staff" },
            { value: "hire", label: "Hire or reward", body: "Paid passengers or other people’s goods: taxi, ride-hailing, keke, okada, haulage" },
          ],
          review: ["hire"],
        },
        {
          id: "fleet",
          label: "How many vehicles are you insuring?",
          layout: "pair",
          choices: [
            { value: "one", label: "Just this one", body: "One vehicle" },
            { value: "fleet", label: "Several", body: "A fleet of vehicles" },
          ],
          notOnline: ["fleet"],
        },
        {
          id: "registered",
          label: "Is the vehicle registered in Nigeria?",
          layout: "pair",
          choices: [
            { value: "yes", label: "Yes", body: "Nigerian plate number" },
            { value: "no", label: "No", body: "Foreign or temporary plates" },
          ],
          notOnline: ["no"],
        },
        {
          id: "claims",
          label: "Any accident claims in the last 3 years?",
          hint: "Count claims on any vehicle you drove, even if it was not your fault.",
          layout: "pair",
          choices: [
            { value: "none", label: "None", body: "No claims" },
            { value: "some", label: "One or more", body: "We may ask for details" },
          ],
          review: ["some"],
        },
      ],
    },
    application: {
      title: "Your vehicle and driver",
      intro: "The insurer uses these to price your cover. Your answers stay with this item.",
      why: [
        "We share these answers only with {insurer} to price this item.",
        "Your contact details come from checkout, so you do not need to repeat them for each item.",
      ],
      sections: [
        {
          title: "The vehicle",
          fields: [
            {
              id: "vehicle",
              kind: "choice",
              label: "Type of vehicle",
              choices: Object.entries(VEHICLE_TYPES).map(([value, t]) => ({ value, label: t.label, body: `${t.body} Third-party NGN ${t.thirdParty.toLocaleString("en-NG")} a year.` })),
              error: "Choose the type of vehicle.",
            },
            { id: "plate", kind: "text", label: "Registration number", hint: "As shown on the plate", placeholder: "LAG-482-KJ", pattern: "^[A-Za-z]{2,3}[- ]?\\d{2,3}[- ]?[A-Za-z]{2}$", error: "Enter the plate number, like LAG-482-KJ.", max: 12 },
            {
              id: "model",
              kind: "select",
              label: "Make and model",
              hint: "Choose from the list",
              options: ["Toyota Camry", "Toyota Corolla", "Toyota Highlander", "Toyota RAV4", "Toyota Yaris", "Honda Accord", "Honda CR-V", "Lexus RX 350", "Hyundai Elantra", "Kia Rio", "Toyota Hilux", "Other"],
              error: "Choose the make and model.",
              when: { field: "vehicle", is: ["car"] },
            },
            { id: "make", kind: "text", label: "Make and model", hint: "As on the vehicle licence", placeholder: "Bajaj RE, Toyota Hiace, Mack Granite", pattern: "^.{2,60}$", error: "Enter the make and model, like Toyota Hiace.", max: 60, when: { field: "vehicle", not: ["", "car"] } },
            { id: "year", kind: "number", label: "Year", hint: "Year of manufacture", min: 1990, max: 2027, error: "Enter a year between 1990 and 2027." },
            { id: "colour", kind: "select", label: "Colour", hint: "As registered", options: ["Black", "White", "Silver", "Grey", "Blue", "Red", "Green", "Yellow", "Brown", "Gold", "Other"], error: "Choose the vehicle’s colour." },
            { id: "chassis", kind: "text", label: "Chassis number (VIN)", hint: "On the vehicle licence or the frame", placeholder: "JTDBR32E720123456", pattern: "^[A-Za-z0-9]{11,17}$", error: "Enter the chassis number: 11 to 17 letters and numbers.", max: 17 },
            { id: "engine", kind: "text", label: "Engine number", hint: "On the vehicle licence", placeholder: "2ZR1234567", pattern: "^[A-Za-z0-9-]{5,20}$", error: "Enter the engine number: 5 to 20 letters and numbers.", max: 20 },
            { id: "ownership", kind: "select", label: "Ownership", options: ["I own it", "Financed (loan or hire purchase)", "Leased"], error: "Say whether you own, finance or lease the vehicle." },
            { id: "lender", kind: "text", label: "Lender or lessor", hint: "Named on the policy as having an interest in the vehicle", placeholder: "Bank or finance company", pattern: "^.{2,80}$", error: "Enter who financed or leases the vehicle.", max: 80, when: { field: "ownership", is: ["Financed (loan or hire purchase)", "Leased"] } },
            {
              id: "previous",
              kind: "select",
              label: "Insured before with",
              hint: "The vehicle’s last insurer, if any",
              options: ["Not insured before", "Leadway Assurance", "AIICO Insurance", "AXA Mansard", "Cornerstone Insurance", "Custodian and Allied", "NEM Insurance", "Rex Insurance", "Sovereign Trust", "Other insurer"],
              error: "Choose the vehicle’s last insurer, or Not insured before.",
            },
            { id: "prevPolicy", kind: "text", label: "Last policy number", hint: "If you have it", placeholder: "On the old certificate", pattern: "^[A-Za-z0-9/ -]{3,40}$", error: "Enter the policy number as letters, numbers, dashes or slashes.", max: 40, optional: true, when: { field: "previous", not: ["", "Not insured before"] } },
            { id: "prevExpiry", kind: "date", label: "Last policy ended or ends", hint: "If you know it", error: "Enter a real date.", optional: true, when: { field: "previous", not: ["", "Not insured before"] } },
          ],
        },
        {
          title: "Cover",
          fields: [
            {
              id: "cover",
              kind: "choice",
              label: "Type of cover",
              choices: [
                { value: "third_party", label: "Third-party", body: "Required by law. Covers damage to other people’s property, up to the limit for your vehicle type. The price for each vehicle type is shown above." },
                { value: "tpft", label: "Third-party, fire and theft", body: "Third-party cover plus your own vehicle if it is stolen or catches fire. The insurer prices it from your answers." },
                { value: "comprehensive", label: "Comprehensive", body: "5% of the vehicle’s value a year. Third-party cover plus damage to or theft of your own vehicle. Photos needed first." },
              ],
              error: "Choose the type of cover.",
            },
            { id: "value", kind: "money", label: "Estimated value", hint: "What it would cost to replace today. Fire, theft and comprehensive cover are priced on this.", min: 100_000, max: 150_000_000, error: "Enter a value between NGN 100,000 and NGN 150,000,000.", when: { field: "cover", is: ["tpft", "comprehensive"] } },
            { id: "accessories", kind: "text", label: "Accessories or changes", hint: "Anything added after purchase that you want covered, like a tracker or custom rims. Leave empty if none.", placeholder: "Tracker, roof rack", pattern: "^.{2,160}$", error: "Describe the accessories in a few words, or leave it empty.", max: 160, optional: true, when: { field: "cover", is: ["comprehensive"] } },
          ],
        },
        {
          title: "Main driver",
          fields: [
            {
              id: "driver",
              kind: "choice",
              label: "Who drives it most?",
              choices: [
                { value: "me", label: "Me", body: "The person paying for this order" },
                { value: "other", label: "Someone else", body: "A family member, driver or rider" },
              ],
              error: "Choose who drives the vehicle most.",
            },
            { id: "driverName", kind: "text", label: "Driver’s full name", placeholder: "As on their licence", pattern: "^[A-Za-z][A-Za-z' .-]{2,79}$", error: "Enter the driver’s full name.", max: 80, when: { field: "driver", is: ["other"] } },
            { id: "licence", kind: "text", label: "Driver’s licence number", hint: "On the front of the licence", placeholder: "ABC12345AA12", pattern: "^[A-Za-z0-9-]{8,16}$", error: "Enter the licence number: 8 to 16 letters and numbers.", max: 16 },
            { id: "licenceExpiry", kind: "date", label: "Licence expiry date", hint: "The licence must still be valid", error: "Enter an expiry date that has not passed.", future: true },
          ],
        },
        startSection,
      ],
    },
  },
};

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

/**
 * HMII (Hybrid multi-peril crop insurance), underwritten by Rex Insurance (client feedback, Nov 2026).
 * The questions follow Rex's crop proposal form, kept to what Rex needs to price one crop on one farm.
 */
questionSets.hmii = {
  eligibility: {
    title: "A few questions about your farm",
    intro: "Three quick checks to see if this cover fits. Your price comes next.",
    why: [
      "{insurer} covers grains and food crops on farms in Nigeria.",
      "If your answers do not fit, we show you who can help instead. Nothing is charged.",
    ],
    questions: [
      {
        id: "location",
        label: "Is the farm in Nigeria?",
        layout: "pair",
        choices: [
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ],
        notOnline: ["no"],
      },
      {
        id: "cropType",
        label: "What do you grow?",
        choices: [
          { value: "grains", label: "Grains", body: "Maize, rice, soya, sorghum and similar" },
          { value: "food", label: "Food crops", body: "Cassava, yam and similar" },
          { value: "other", label: "Something else", body: "Tree crops, vegetables or livestock" },
        ],
        notOnline: ["other"],
      },
      {
        id: "losses",
        label: "Any crop losses in the last 10 years?",
        hint: "From flood, drought, pests, disease, fire or anything else.",
        layout: "pair",
        choices: [
          { value: "none", label: "None" },
          { value: "some", label: "One or more", body: "Rex may ask for details" },
        ],
        review: ["some"],
      },
    ],
  },
  application: {
    title: "Your farm and crop",
    intro: "From Rex’s crop proposal form. Rex uses these to price your cover.",
    why: [
      "We share these answers only with {insurer} to price this cover.",
      "Your identity details come from your account, so you do not repeat them here.",
    ],
    sections: [
      {
        title: "The farm",
        fields: [
          { id: "farmName", kind: "text", label: "Farm name", placeholder: "Green Acres Farm", error: "Enter the farm’s name.", max: 80 },
          { id: "farmAddress", kind: "text", label: "Farm address", hint: "Village or town, LGA and state", placeholder: "Kuje, Abuja FCT", error: "Enter where the farm is.", max: 160 },
          { id: "gps", kind: "text", label: "GPS location", hint: "Latitude and longitude of the farm. Open a map app, hold your finger on the farm and copy the numbers.", placeholder: "8.8796, 7.2273", pattern: "^-?\\d{1,2}\\.\\d+\\s*,\\s*-?\\d{1,3}\\.\\d+$", error: "Enter the latitude and longitude, like 8.8796, 7.2273.", max: 40 },
          { id: "size", kind: "number", label: "Farm size (hectares)", min: 1, max: 5000, error: "Enter the farm size, from 1 to 5,000 hectares." },
          { id: "years", kind: "number", label: "Years farming here", min: 0, max: 80, error: "Enter how many years, from 0 to 80." },
          { id: "soil", kind: "select", label: "Main soil type", options: ["Loamy", "Sandy", "Clay", "Silt", "Mixed", "Not sure"], error: "Choose the main soil type." },
        ],
      },
      {
        title: "The crop to insure",
        fields: [
          { id: "crop", kind: "select", label: "Crop", options: ["Maize", "Rice", "Soybean", "Sorghum", "Millet", "Cassava", "Yam", "Other grain or food crop"], error: "Choose the crop." },
          { id: "hectares", kind: "number", label: "Hectares planted", min: 1, max: 5000, error: "Enter the hectares planted, from 1 to 5,000." },
          { id: "planting", kind: "select", label: "Planting month", options: MONTHS, error: "Choose the planting month." },
          { id: "harvest", kind: "select", label: "Harvest month", options: MONTHS, error: "Choose the harvest month." },
          {
            id: "production",
            kind: "choice",
            label: "How do you farm?",
            choices: [
              { value: "conventional", label: "Conventional" },
              { value: "integrated", label: "Integrated", body: "Some chemicals, some natural methods" },
              { value: "organic", label: "Organic" },
            ],
            error: "Choose how you farm.",
          },
          {
            id: "irrigation",
            kind: "choice",
            label: "Is the crop irrigated?",
            choices: [
              { value: "yes", label: "Yes" },
              { value: "no", label: "No, rain-fed" },
            ],
            error: "Say whether the crop is irrigated.",
          },
        ],
      },
      {
        title: "Cover",
        fields: [
          { id: "sumInsured", kind: "money", label: "Amount to insure", hint: "Usually what it costs to grow the crop: seed, fertiliser, labour and land preparation", min: 100_000, max: 500_000_000, error: "Enter an amount between NGN 100,000 and NGN 500,000,000." },
          { id: "threat", kind: "select", label: "Biggest risk to this crop", options: ["Drought", "Flood", "Excess rain", "Pests", "Diseases", "Fire", "Windstorm", "Hail"], error: "Choose the biggest risk." },
          {
            id: "refused",
            kind: "choice",
            label: "Has an insurer ever refused or cancelled crop cover for you?",
            choices: [
              { value: "no", label: "No" },
              { value: "yes", label: "Yes" },
            ],
            error: "Answer yes or no.",
          },
          startSection.fields[0],
        ],
      },
    ],
  },
};

/** Leadway's one-year term life options (published prices, Nov 2026 requirements document). No medical examination. */
export const TERM_LIFE_PLANS = {
  lw500: { cover: 500_000, premium: 7_500 },
  lw1000: { cover: 1_000_000, premium: 10_000 },
} as const;

/**
 * Individual life: Leadway's one-year term life, renewable each year. Questions follow the term assurance
 * questionnaire in the requirements document, kept to what these two pre-priced options need. Identity, NIN,
 * BVN, occupation and next of kin come from KYC at checkout.
 */
questionSets["individual-life"] = {
  eligibility: {
    title: "A few questions about your cover",
    intro: "Two quick checks to see if this cover fits. Your price comes next.",
    why: [
      "{insurer} sells these plans online only to people insuring their own life.",
      "If your answers do not fit, we show you who can help instead. Nothing is charged.",
    ],
    questions: [
      {
        id: "lifeAssured",
        label: "Whose life is the cover for?",
        layout: "pair",
        choices: [
          { value: "me", label: "My own", body: "You are the person insured" },
          { value: "other", label: "Someone else’s", body: "A spouse, parent or employee" },
        ],
        notOnline: ["other"],
      },
      {
        id: "hazardous",
        label: "Do you take part in hazardous activities?",
        hint: "Hazardous sports or other high-risk activities, at work or in your free time.",
        layout: "pair",
        choices: [
          { value: "no", label: "No" },
          { value: "yes", label: "Yes", body: "The insurer may ask for details" },
        ],
        review: ["yes"],
      },
    ],
  },
  application: {
    title: "Your plan and beneficiary",
    intro: "Leadway’s one-year term life. No medical examination. Renew each year.",
    why: [
      "We share these answers only with {insurer} to issue this cover.",
      "Your identity, occupation and next of kin come from checkout, so you do not repeat them here.",
    ],
    sections: [
      {
        title: "Your plan",
        fields: [
          {
            id: "plan",
            kind: "choice",
            label: "Your plan",
            choices: [
              { value: "lw500", label: "NGN 500,000 cover", body: "NGN 7,500 a year" },
              { value: "lw1000", label: "NGN 1,000,000 cover", body: "NGN 10,000 a year" },
            ],
            error: "Choose a plan.",
          },
        ],
      },
      {
        title: "About you",
        fields: [
          { id: "marital", kind: "select", label: "Marital status", options: ["Single", "Married", "Divorced", "Widowed"], error: "Choose your marital status." },
          { id: "smoking", kind: "select", label: "Do you smoke or use tobacco?", options: ["Never", "I used to", "Yes"], error: "Say whether you smoke or use tobacco." },
          { id: "existing", kind: "select", label: "Other life cover", hint: "Life policies you already have, with any insurer", options: ["None", "One policy", "Two or more"], error: "Say whether you have other life cover." },
        ],
      },
      {
        title: "Beneficiary",
        fields: [
          { id: "beneficiary", kind: "text", label: "Full name", hint: "Who receives the benefit if you die during the term", placeholder: "Chiamaka Okafor", error: "Enter your beneficiary’s full name.", max: 80 },
          { id: "relationship", kind: "select", label: "Relationship to you", options: ["Spouse", "Child", "Parent", "Sibling", "Other relative", "Other"], error: "Choose how they are related to you." },
          { id: "beneficiaryPhone", kind: "text", label: "Their phone number", placeholder: "0803 123 4567", pattern: "^(\\+?234|0)[789][01][\\d ]{8,10}$", error: "Enter a Nigerian mobile number, like 0803 123 4567.", max: 16 },
        ],
      },
      startSection,
    ],
  },
};

/**
 * Personal accident (Rex Insurance): the individual questionnaire in the requirements document (3.2 A), priced at the
 * five annual benefit bands Rex's online quote portal displays. The document asks for the band-to-product mapping to
 * be confirmed with Rex (products.json approvalRequiredBeforePublication). Hazardous work or activities and past
 * accident claims go to Rex to price, like other reviewed proposals.
 */
export const PA_PLANS = {
  a: { label: "Option A", premium: 4_250, cover: 500_000 },
  b: { label: "Option B", premium: 6_375, cover: 750_000 },
  c: { label: "Option C", premium: 8_500, cover: 1_000_000 },
  d: { label: "Option D", premium: 12_750, cover: 1_500_000 },
  e: { label: "Option E", premium: 17_000, cover: 2_000_000 },
} as const;
export type PaPlan = keyof typeof PA_PLANS;

questionSets["personal-accident"] = {
  eligibility: {
    title: "A few questions about you",
    intro: "Three quick checks to see if this cover fits. Your price comes next.",
    why: [
      "{insurer} covers one person per application online. Groups and staff are arranged with an advisor.",
      "Some work and activities carry more risk, so {insurer} looks at them before it prices your cover. Nothing is charged.",
    ],
    questions: [
      {
        id: "who",
        label: "Who is the cover for?",
        layout: "pair",
        choices: [
          { value: "me", label: "Me", body: "One person" },
          { value: "group", label: "A group", body: "Staff, members or a cooperative" },
        ],
        notOnline: ["group"],
      },
      {
        id: "hazard",
        label: "Do you take part in hazardous sports or other high-risk activities?",
        hint: "At work or in your free time.",
        layout: "pair",
        choices: [
          { value: "no", label: "No" },
          { value: "yes", label: "Yes", body: "Rex looks at it first" },
        ],
        review: ["yes"],
      },
      {
        id: "accidents",
        label: "Any accident or disability claims in the last 3 years?",
        layout: "pair",
        choices: [
          { value: "none", label: "None" },
          { value: "some", label: "One or more", body: "Rex may ask for details" },
        ],
        review: ["some"],
      },
    ],
  },
  application: {
    title: "Your cover",
    intro: "From the personal accident proposal Rex uses. Your identity details come from your account.",
    why: [
      "We share these answers only with {insurer} to price and issue this cover.",
      "The plan sets the most {insurer} pays for an accidental death or permanent disability, with a smaller amount for medical bills.",
    ],
    sections: [
      {
        title: "Plan",
        fields: [
          {
            id: "plan",
            kind: "choice",
            label: "Choose your plan",
            choices: Object.entries(PA_PLANS).map(([value, p]) => ({
              value,
              label: `${p.label}: up to NGN ${p.cover.toLocaleString("en-NG")}`,
              body: `NGN ${p.premium.toLocaleString("en-NG")} a year`,
            })),
            error: "Choose a plan.",
          },
        ],
      },
      {
        // Occupation and employer come from the identity check and Rex's checkout details, so they are not asked twice.
        title: "Your health",
        fields: [
          { id: "medical", kind: "choice", label: "Any condition that affects your movement, sight or hearing?", choices: [{ value: "no", label: "No" }, { value: "yes", label: "Yes", body: "Rex may ask for details" }], error: "Say whether you have such a condition." },
        ],
      },
      {
        title: "Beneficiary",
        fields: [
          { id: "beneficiary", kind: "text", label: "Full name", hint: "Who receives the benefit if you die in an accident", placeholder: "Chiamaka Okafor", pattern: "^.{3,80}$", error: "Enter your beneficiary’s full name.", max: 80 },
          { id: "relationship", kind: "select", label: "Relationship to you", options: ["Spouse", "Child", "Parent", "Sibling", "Other relative", "Other"], error: "Choose how they are related to you." },
          { id: "beneficiaryPhone", kind: "text", label: "Their phone number", placeholder: "0803 123 4567", pattern: "^(\\+?234|0)[789][01][\\d ]{8,10}$", error: "Enter a Nigerian mobile number, like 0803 123 4567.", max: 16 },
        ],
      },
      startSection,
    ],
  },
};

/**
 * Products whose reviewed items the insurer prices by hand from the proposal: every answer goes to it, and its quote
 * comes back later. Property and group life always; motor for fire and theft, hire or reward, or past claims;
 * personal accident for hazardous work, past claims or a condition affecting movement.
 */
export const QUOTED_BY_INSURER = new Set(["property", "motor", "group-life", "personal-accident"]);

/**
 * Property (Rex Insurance): the individual and corporate property questionnaires in the requirements document (3.3),
 * with the pecuniary covers (money, fidelity guarantee, business interruption, goods in transit) as extras for
 * business premises. There is no published tariff, so Rex prices each proposal and staff record its quote
 * (admin › Carts and orders). Business premises are bought in the company's name, with company KYC at checkout.
 */
const BUSINESS = { field: "type", is: ["commercial"] };
const notBusiness = { field: "type", not: ["commercial"] };
const money = (id: string, label: string, hint: string, when: { field: string; is?: string[]; not?: string[] }, optional = false): Field => ({
  id,
  kind: "money",
  label,
  hint,
  min: 10_000,
  max: 50_000_000_000,
  error: `Enter ${label.toLowerCase()} in naira${optional ? ", or leave it empty" : ""}.`,
  when,
  optional,
});

questionSets.property = {
  eligibility: {
    title: "A few questions about your property",
    intro: "Two quick checks to see if this cover fits. Rex prices it from your answers.",
    why: [
      "{insurer} quotes homes, mixed-use buildings and business premises online. Business premises are insured in your company’s name.",
      "If your answers do not fit, we show you who can help instead. Nothing is charged.",
    ],
    questions: [
      {
        id: "location",
        label: "Is the property in Nigeria?",
        layout: "pair",
        choices: [
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ],
        notOnline: ["no"],
      },
      {
        id: "type",
        label: "What kind of property is it?",
        choices: [
          { value: "residential", label: "A home", body: "House, flat or duplex" },
          { value: "mixed", label: "Mixed use", body: "A home with a shop or office in the same building" },
          { value: "commercial", label: "Business premises", body: "Office, shop, warehouse or factory, insured in your company’s name" },
        ],
      },
    ],
  },
  application: {
    title: "Your property",
    intro: "From the property proposal Rex uses. Rex prices your cover from these answers.",
    why: [
      "We send these answers only to {insurer}, which prices this property. We email you when the price is ready, usually within 1 working day.",
      "Your identity details come from your account, so you do not repeat them here.",
    ],
    sections: [
      {
        title: "The property",
        fields: [
          { id: "address", kind: "text", label: "Address", hint: "Street, town, LGA and state", placeholder: "14 Admiralty Way, Lekki, Eti-Osa, Lagos", error: "Enter the property’s full address.", max: 160 },
          { id: "activity", kind: "text", label: "What the business does here", hint: "The work done at these premises", placeholder: "Warehouse for packaged foods", pattern: "^.{3,160}$", error: "Say what the business does at these premises.", max: 160, when: BUSINESS },
          { id: "otherPremises", kind: "text", label: "Other premises to insure", hint: "Addresses of any other locations, separated by semicolons. Leave empty if none.", placeholder: "Plot 5, Trans-Amadi, Port Harcourt", pattern: "^.{3,400}$", error: "List the other addresses, or leave it empty.", max: 400, optional: true, when: BUSINESS },
          {
            id: "ownership",
            kind: "choice",
            label: "Your connection to it",
            choices: [
              { value: "owner", label: "Owner" },
              { value: "tenant", label: "Tenant", body: "You insure your contents only" },
              { value: "mortgagee", label: "Mortgage lender", body: "You hold a mortgage on it" },
            ],
            error: "Say whether you own, rent or hold a mortgage on it.",
          },
          { id: "occupancy", kind: "select", label: "Who lives in it", options: ["I live in it", "Rented out", "Empty"], error: "Say who lives in it.", when: notBusiness },
          { id: "occupancyBusiness", kind: "select", label: "Who uses it", options: ["Only our company", "Shared with other businesses", "Partly empty"], error: "Say who uses the premises.", when: BUSINESS },
          { id: "construction", kind: "select", label: "Built with", hint: "The walls and frame", options: ["Concrete or block", "Steel", "Timber", "Mixed"], error: "Choose what it is built with." },
          { id: "built", kind: "number", label: "Year built", min: 1900, max: 2027, error: "Enter a year between 1900 and 2027." },
          { id: "floors", kind: "number", label: "Number of floors", min: 1, max: 60, error: "Enter the number of floors, from 1 to 60." },
        ],
      },
      {
        title: "Values",
        fields: [
          { id: "building", kind: "money", label: "Building value", hint: "What it would cost to rebuild today, not the market price", min: 1_000_000, max: 50_000_000_000, error: "Enter a value between NGN 1,000,000 and NGN 50,000,000,000.", when: { field: "ownership", is: ["owner", "mortgagee"] } },
          { id: "contents", kind: "money", label: "Contents value", hint: "Furniture, electronics, appliances and belongings, or office furniture and equipment", min: 100_000, max: 10_000_000_000, error: "Enter a value between NGN 100,000 and NGN 10,000,000,000." },
          money("stock", "Stock value", "The most stock you hold at any time. Leave empty if none.", BUSINESS, true),
          money("machinery", "Machinery and equipment", "Plant, machines and equipment, at replacement value. Leave empty if none.", BUSINESS, true),
        ],
      },
      {
        title: "Security and fire protection",
        fields: [
          { id: "security", kind: "select", label: "Security", options: ["Locks only", "Locks and burglar-proofing", "Alarm or CCTV", "Security guard", "Guard with alarm or CCTV"], error: "Choose the security at the property." },
          { id: "fire", kind: "select", label: "Fire protection", options: ["None", "Fire extinguishers", "Extinguishers and smoke alarms", "Sprinklers"], error: "Choose the fire protection at the property." },
        ],
      },
      {
        title: "Cover",
        fields: [
          { id: "cover", kind: "select", label: "Cover you want", options: ["Fire and special perils", "Fire and burglary", "Fire, burglary and flood", "All risks"], error: "Choose the cover you want." },
          { id: "allRisksItems", kind: "text", label: "Items to insure against all risks", hint: "What they are, their value and where they are kept or taken", placeholder: "2 laptops, NGN 1,800,000, office and site visits", pattern: "^.{3,300}$", error: "Describe the items, their value and where they are kept.", max: 300, when: { field: "cover", is: ["All risks"] } },
          {
            id: "extras",
            kind: "multi",
            label: "Extra business covers",
            hint: "Choose any you want Rex to price as well. Leave all unticked if none.",
            choices: [
              { value: "money", label: "Money", body: "Cash on the premises and on the way to the bank" },
              { value: "fidelity", label: "Fidelity guarantee", body: "Theft or fraud by your employees" },
              { value: "bi", label: "Business interruption", body: "Lost profit while you recover from damage" },
              { value: "git", label: "Goods in transit", body: "Goods while they are carried by road or rail" },
            ],
            error: "Choose from the list.",
            optional: true,
            when: BUSINESS,
          },
          {
            id: "losses",
            kind: "choice",
            label: "Any fire, flood, burglary or other losses here in the last 5 years?",
            choices: [
              { value: "none", label: "None" },
              { value: "some", label: "One or more", body: "Rex may ask for details" },
            ],
            error: "Say whether there were any losses.",
          },
          { id: "currentInsurer", kind: "text", label: "Insured now with", hint: "The current insurer and when that cover ends. Leave empty if not insured.", placeholder: "AIICO Insurance, ends 31 Dec 2026", pattern: "^.{2,120}$", error: "Enter the insurer and end date, or leave it empty.", max: 120, optional: true, when: BUSINESS },
          startSection.fields[0],
        ],
      },
      {
        title: "Money",
        fields: [
          money("cashMax", "Most cash held at once", "On the premises, at the busiest time", { field: "extras", is: ["money"] }),
          money("cashAverage", "Usual cash balance", "On a normal day", { field: "extras", is: ["money"] }),
          { id: "cashTransit", kind: "select", label: "Cash taken to the bank", options: ["Every day", "A few times a week", "Weekly", "Less often"], error: "Say how often cash goes to the bank.", when: { field: "extras", is: ["money"] } },
          { id: "safe", kind: "select", label: "Where cash is kept", options: ["Locked safe", "Locked drawer or cabinet", "Not locked away"], error: "Say where the cash is kept.", when: { field: "extras", is: ["money"] } },
        ],
      },
      {
        title: "Fidelity guarantee",
        fields: [
          { id: "fgStaff", kind: "number", label: "Employees handling cash or stock", min: 1, max: 5_000, error: "Enter the number of employees, from 1 to 5,000.", when: { field: "extras", is: ["fidelity"] } },
          { id: "fgPositions", kind: "text", label: "Their positions", placeholder: "Cashiers, storekeeper, accountant", pattern: "^.{3,200}$", error: "List the positions of the employees handling cash or stock.", max: 200, when: { field: "extras", is: ["fidelity"] } },
          money("fgEach", "Most entrusted to one employee", "The largest amount any one employee could take", { field: "extras", is: ["fidelity"] }),
          money("fgTotal", "Limit for all employees", "The total cover for the year", { field: "extras", is: ["fidelity"] }),
        ],
      },
      {
        title: "Business interruption",
        fields: [
          money("turnover", "Annual turnover", "From the latest accounts", { field: "extras", is: ["bi"] }),
          money("grossProfit", "Gross profit", "Turnover less the cost of goods sold", { field: "extras", is: ["bi"] }),
          money("standing", "Fixed costs", "Rent, salaries and other costs that continue while you are closed", { field: "extras", is: ["bi"] }),
          { id: "biPeriod", kind: "select", label: "Indemnity period", hint: "How long recovery could take", options: ["3 months", "6 months", "12 months", "18 months", "24 months"], error: "Choose the indemnity period.", when: { field: "extras", is: ["bi"] } },
          { id: "continuity", kind: "text", label: "Business continuity plans", hint: "Back-up premises, suppliers or generators. Leave empty if none.", pattern: "^.{3,200}$", error: "Describe the plans, or leave it empty.", max: 200, optional: true, when: { field: "extras", is: ["bi"] } },
        ],
      },
      {
        title: "Goods in transit",
        fields: [
          { id: "gitGoods", kind: "text", label: "Goods carried", placeholder: "Packaged foods and drinks", pattern: "^.{3,160}$", error: "Say what goods are carried.", max: 160, when: { field: "extras", is: ["git"] } },
          { id: "gitConveyance", kind: "select", label: "Carried by", options: ["Our own vehicles", "Hired vehicles", "Courier or haulage company", "Rail", "Mixed"], error: "Choose how the goods are carried.", when: { field: "extras", is: ["git"] } },
          { id: "gitRoute", kind: "text", label: "Usual routes and distance", placeholder: "Lagos to Ibadan and Abeokuta, up to 150 km", pattern: "^.{3,200}$", error: "Describe the usual routes and distance.", max: 200, when: { field: "extras", is: ["git"] } },
          money("gitPerCarriage", "Most carried in one trip", "The value of the largest single load", { field: "extras", is: ["git"] }),
          money("gitAnnual", "Total carried in a year", "An estimate of all loads together", { field: "extras", is: ["git"] }),
        ],
      },
    ],
  },
};

/**
 * Group life (Leadway): the corporate group term assurance questionnaire and the employer duty in NIIRA 2025
 * section 68 (requirements document 3.5 B and D). Every employee is insured for at least 3 times their annual total
 * emolument; the employer gives each employee's name, address, grade level and beneficiaries in a register.
 * Leadway prices the scheme from its group life rate on the total sum assured, so staff record its quote.
 */
export const GROUP_LIFE_MIN_MULTIPLE = 3;
export const REGISTER_TEMPLATE = "/templates/group-life-employee-register.csv";

questionSets["group-life"] = {
  eligibility: {
    title: "A few questions about your scheme",
    intro: "Two quick checks to see if this cover fits. Leadway prices it from your employee register.",
    why: [
      "{insurer} quotes group life online for employers insuring their own employees in Nigeria. It is insured in your company’s name.",
      "If your answers do not fit, we show you who can help instead. Nothing is charged.",
    ],
    questions: [
      {
        id: "group",
        label: "Who is the cover for?",
        choices: [
          { value: "employees", label: "Our employees", body: "Required by law for every employer" },
          { value: "members", label: "Members of a group", body: "A cooperative, association or union" },
        ],
        notOnline: ["members"],
      },
      {
        id: "location",
        label: "Do the employees work in Nigeria?",
        layout: "pair",
        choices: [
          { value: "yes", label: "Yes" },
          { value: "no", label: "No", body: "Some or all work abroad" },
        ],
        notOnline: ["no"],
      },
    ],
  },
  application: {
    title: "Your group life scheme",
    intro: "From the group life proposal Leadway uses. Leadway prices the scheme from these answers and your register.",
    why: [
      "We send these answers and the register only to {insurer}, which prices the scheme. We email you when the price is ready, usually within 1 working day.",
      "The law asks for each employee’s name, address, grade level and beneficiaries, so the register has a row for each person.",
    ],
    sections: [
      {
        title: "Cover",
        fields: [
          {
            id: "basis",
            kind: "choice",
            label: "Cover for each employee",
            choices: [
              { value: "minimum", label: "3 times annual pay", body: "The minimum the law requires (NIIRA 2025, section 68)" },
              { value: "higher", label: "A higher multiple", body: "For example 4 or 5 times annual pay" },
            ],
            error: "Choose the cover for each employee.",
          },
          { id: "multiple", kind: "number", label: "Times annual pay", hint: "From 4 to 10", min: 4, max: 10, error: "Enter a multiple from 4 to 10.", when: { field: "basis", is: ["higher"] } },
          { id: "categories", kind: "text", label: "Employee categories", hint: "If cover differs between groups of staff. Leave empty if everyone gets the same.", placeholder: "Management 5 times, all other staff 3 times", pattern: "^.{3,200}$", error: "Describe the categories, or leave it empty.", max: 200, optional: true },
        ],
      },
      {
        title: "Employee register",
        fields: [
          {
            id: "register",
            kind: "file",
            label: "Employee register (CSV)",
            hint: "One row per employee: name, address, date of birth, gender, job title, grade level, annual pay and beneficiary. Save it as CSV, up to 2 MB.",
            accept: ".csv,text/csv",
            maxMb: 2,
            error: "Upload the register as a CSV file, up to 2 MB.",
            template: { href: REGISTER_TEMPLATE, label: "Download the register template" },
          },
        ],
      },
      {
        title: "Current cover and claims",
        fields: [
          {
            id: "existing",
            kind: "select",
            label: "Group life cover now",
            options: ["No group life cover now", "Leadway Assurance", "AIICO Insurance", "AXA Mansard", "Custodian and Allied", "FBN Insurance", "NEM Insurance", "Other insurer"],
            error: "Choose your current group life insurer, or No group life cover now.",
          },
          { id: "existingEnds", kind: "date", label: "Current cover ends", hint: "If you know it", error: "Enter a real date.", optional: true, when: { field: "existing", not: ["", "No group life cover now"] } },
          {
            id: "claims",
            kind: "choice",
            label: "Any death claims under group life in the last 3 years?",
            choices: [
              { value: "none", label: "None" },
              { value: "some", label: "One or more", body: "Leadway may ask for details" },
            ],
            error: "Say whether there were any claims.",
          },
        ],
      },
      startSection,
    ],
  },
};

export function questionsFor(productId: string): QuestionSet | null {
  return questionSets[productId] ?? null;
}

/** Replaces {insurer} in a "Why we ask" line. */
export const withInsurer = (s: string, insurer: string) => s.replaceAll("{insurer}", insurer);
