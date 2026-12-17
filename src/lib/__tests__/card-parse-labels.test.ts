import { describe, expect, it } from "vitest";
import { parseCard } from "@/lib/card-parse";

/** Cases found while testing 820 generated cards and 480 rendered card photos (11 Dec 2026). */
describe("phone labels as cards print them", () => {
  it("reads Tel., Ph., Off., Cell Phone:, Mo: and labels after the number", () => {
    const f = parseCard(`John Smith
Sales Manager
Acme Foods Inc.
Tel. 212.555.0134
Cell Phone: 917.555.2211
jsmith@acmefoods.com`);
    expect([f.phone, f.mobile]).toEqual(["(212) 555-0134", "(917) 555-2211"]);
    const g = parseCard(`Emily Bruno
Co-Owner
(954)555-2347 (mobile)
404 555-8100 x385 (office)
emily@sorrentokitchen.com`);
    expect([g.mobile, g.phone]).toEqual(["(954) 555-2347", "(404) 555-8100 ext. 385"]);
    const h = parseCard(`Bodhi Nelson
Buyer
Off. 1-305-555-2952 | Mo: 786/555-1500
bodhi@fortunaimports.com`);
    expect([h.phone, h.mobile]).toEqual(["(305) 555-2952", "(786) 555-1500"]);
  });

  it("reads an office label the reader saw as a zero", () => {
    const f = parseCard(`Luca Hernandez
Business Development Manager
0. 212/555-9283
C (646)555-3454
luca.hernandez@brooklynmarket.com`);
    expect([f.phone, f.mobile]).toEqual(["(212) 555-9283", "(646) 555-3454"]);
  });

  it("keeps a second office number in the note instead of losing it", () => {
    const f = parseCard(`Bob Lee
Owner
Tel. (646) 555-1212
Ph. 646 555 1313
bob@leeimports.com`);
    expect(f.phone).toBe("(646) 555-1212");
    expect(f.rest).toContain("Tel (646) 555-1313");
  });

  it("strips E. and W. labels from the email and website", () => {
    const f = parseCard(`Thomas Martin
President
E. tmartin@fortunafinefoods.com
W. www.fortunafinefoods.com
FORTUNA FINE FOODS`);
    expect([f.email, f.website, f.company]).toEqual(["tmartin@fortunafinefoods.com", "www.fortunafinefoods.com", "Fortuna Fine Foods"]);
  });

  it("drops a phone label left behind in a two-column card", () => {
    const f = parseCard(`Pacific Rim Hospitality Group
Kenji Baker
Managing Partner ~~ Mob:
(646) 555-0101
kenji@pacificrimhospitalitygroup.com`);
    expect(f.job_title).toBe("Managing Partner");
    expect(f.mobile || f.phone).toBe("(646) 555-0101");
  });
});

describe("never saves a doubtful value: flags it with a suggestion", () => {
  it("a website that is only the end of the email's domain", () => {
    const f = parseCard(`Kenji Baker
Operations Manager
kenji@pacificrimhospitalitygroup.com
group.com`);
    expect(f.flags).toContain("website");
    expect(f.suggest?.website).toBe("www.pacificrimhospitalitygroup.com");
  });

  it("a company one letter off its web address", () => {
    const f = parseCard(`Anna Rossi
Buyer
Creat Lakes Food Group
anna@greatlakesfoodgroup.com
www.greatlakesfoodgroup.com`);
    expect(f.flags).toEqual(["company"]);
    expect(f.suggest?.company).toBe("Great Lakes Food Group");
    // No website to settle which one is right: both are flagged.
    const g = parseCard(`Anna Rossi\nBuyer\nCreat Lakes Food Group\nanna@greatlakesfoodgroup.com`);
    expect(g.flags).toEqual(expect.arrayContaining(["company", "email"]));
  });

  it("an email that starts with the last name only", () => {
    const f = parseCard(`Kenji Gonzalez
Buyer
Union Square Specialty Foods
gonzalez@unionsquarespecialtyfoods.com`);
    expect(f.flags).toContain("email");
    expect(f.suggest?.email).toBe("kgonzalez@unionsquarespecialtyfoods.com");
  });

  it("an email ending in .co is offered as .com", () => {
    const f = parseCard(`Mark Lee
Owner
mark@leefoods.co`);
    expect(f.flags).toContain("email");
    expect(f.suggest?.email).toBe("mark@leefoods.com");
  });

  it("a garbled company ending", () => {
    const f = parseCard(`Ann Hill
Buyer
Northstar Brands LLI.C
ann@northstarbrands.com`);
    expect(f.flags).toContain("company");
    expect(f.suggest?.company).toBe("Northstar Brands LLC");
  });

  it("www with a w missing or extra is read as www", () => {
    expect(parseCard(`Franco Rossi\nOwner\nww.franco.com\nfranco@franco.com`).website).toBe("www.franco.com");
    expect(parseCard(`Franco Rossi\nOwner\nwwww.franco.com\nfranco@franco.com`).website).toBe("www.franco.com");
  });
});

describe("found on the second set of card photos", () => {
  it("labels after each number on one line, and a capital I read for l", () => {
    const f = parseCard(`NGOZI COLOMBO
Owner/Operator
(816)555-1498 office 281 555 8021 (mobile) 816-555-3826 (fax)
ngozicolombo@sienagourmet.com
Siena Gourmet
463 EIm Street
Kansas City, MO 64105`);
    expect([f.phone, f.mobile, f.fax]).toEqual(["(816) 555-1498", "(281) 555-8021", "(816) 555-3826"]);
    expect(f.street).toBe("463 Elm Street");
  });

  it("a US number is never taken for a mobile by its digits", () => {
    const f = parseCard(`Wen De la Cruz\nOwner\nCaputo Trading Co.\n305 555-2301 (0)\nwen@caputotrading.com`);
    expect([f.phone, f.mobile]).toEqual(["(305) 555-2301", ""]);
  });
});

it("a phone label read as a symbol is flagged, not guessed", () => {
  const f = parseCard(`Kimberly O'Connor\nPurchasing Agent\n€:1-832-555-5800\nsales@coastalspecialtyfoods.com`);
  expect(f.phone || f.mobile).toBe("(832) 555-5800");
  expect(f.flags.some((x) => x === "phone" || x === "mobile")).toBe(true);
});
