/** The files of a paste. None where it brings a table and its words too: cells of a spreadsheet can come with a picture of them, and the words go in. */
export function pastedFiles({ clipboardData: data }: { clipboardData: DataTransfer | null }): File[] {
  if (!data || (/<table/i.test(data.getData("text/html")) && data.getData("text/plain").trim())) return [];
  return [...data.files];
}
