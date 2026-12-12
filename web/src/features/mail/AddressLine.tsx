import type { MailAddress, MailPersonLink } from "@philotes/shared";
import { Link } from "@mui/material";
import { Fragment } from "react";
import { Link as RouterLink } from "react-router";
import { formatAddress } from "./address";

/** Addresses separated by commas; one that belongs to a person links to that person's page. */
export function AddressLine({ addresses, people }: { addresses: MailAddress[]; people: MailPersonLink[] }) {
  return (
    <>
      {addresses.map((a, index) => {
        const person = people.find((p) => p.address.toLowerCase() === a.address.toLowerCase());
        return (
          <Fragment key={`${a.address}-${index}`}>
            {index > 0 && ", "}
            {person ? (
              <Link component={RouterLink} to={`/people/${person.personId}`} title={person.displayName} sx={{ overflowWrap: "anywhere" }}>
                {formatAddress(a)}
              </Link>
            ) : (
              <span>{formatAddress(a)}</span>
            )}
          </Fragment>
        );
      })}
    </>
  );
}
