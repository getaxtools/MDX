/** A repository home whose README is in none of the places tried; its message key is `errors.remote.readmeNotFound`. */
export class ReadmeNotFoundError extends Error {
  constructor() {
    super('No README was found in the repository');
    this.name = 'ReadmeNotFoundError';
  }
}
