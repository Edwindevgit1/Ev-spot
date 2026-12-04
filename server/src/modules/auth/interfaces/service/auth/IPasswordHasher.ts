export interface IPasswordHasher {
  hash(plain: string): Promise<string>;
  /**
   * When `hashed` is undefined (unknown account) it still does the same amount of work,
   * so response time does not reveal which emails exist. It then returns false.
   */
  compare(plain: string, hashed?: string): Promise<boolean>;
}
