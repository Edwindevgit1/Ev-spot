/** Fields a user may change on their own profile. Email, role and password have their own flows. */
export interface IUpdateProfileRequestDTO {
  name?: string;
  /** Empty string removes the number. Owners cannot remove it. */
  phone?: string;
}
