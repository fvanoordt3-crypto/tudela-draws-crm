import { describe, expect, it } from "vitest";
import { suggestMapping } from "@/lib/column-mapping";
import { buildAttendees, matchAttendees } from "@/lib/show-attendees";
import { companyKey } from "@/lib/normalize";

const headers = ["Company", "First Name", "Last Name", "Title", "Email", "Booth #", "State"];
const rows = [
  ["Eataly USA LLC", "Maria", "Rossi", "Buyer", "maria@eataly.com", "A12", "NY"],
  ["Eataly USA", "Maria", "Rossi", "", "MARIA@eataly.com", "", ""],
  ["Brand New Deli", "Joe", "Smith", "Owner", "joe@brandnewdeli.com", "B3", "CA"],
  ["Northstar Markets", "", "", "", "", "C1", "MN"],
  ["Northstar Market", "Sam", "Lee", "Manager", "", "C1", "MN"],
  ["", "", "", "", "", "", ""],
];

describe("show attendee import", () => {
  const map = suggestMapping(headers);
  it("guesses columns and keeps extras", () => {
    expect(map[0]).toBe("company_name");
    expect(map[4]).toBe("email");
    const r = buildAttendees(headers, rows, map);
    expect(r.drafts).toHaveLength(4);
    expect(r.duplicates).toBe(1);
    expect(r.empty).toBe(1);
    expect(r.drafts[0].extra["Booth #"]).toBe("A12");
  });
  it("matches existing people, known companies and new ones", () => {
    const { drafts } = buildAttendees(headers, rows, map);
    const contacts = [{ id: "c1", first_name: "Maria", last_name: "Rossi", email: "maria@eataly.com", owner_id: "u1", company_id: "co1", company_key: companyKey("Eataly") }];
    const companies = [{ id: "co1", name: "Eataly", key: companyKey("Eataly"), domain: "eataly.com" }, { id: "co2", name: "Northstar Markets", key: companyKey("Northstar Markets"), domain: null }];
    const m = matchAttendees(drafts, contacts, companies);
    expect(m[0]).toMatchObject({ kind: "contact", contactId: "c1", companyId: "co1" });
    expect(m[1]).toMatchObject({ kind: "new" });
    expect(m[2].kind).toBe("company");
    expect(m[2].companyId).toBe("co2");
  });
});
