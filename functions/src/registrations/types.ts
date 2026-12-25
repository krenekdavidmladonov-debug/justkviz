export interface RegistrationCapacity {
  readonly acceptedTeams: number;
  readonly acceptedPeople: number;
  readonly maximumTeams: number;
  readonly maximumPeople: number;
}

export interface RegistrationInput {
  readonly teamName: string;
  readonly normalizedTeamName: string;
  readonly memberCount: number;
  readonly contactEmail: string;
}
