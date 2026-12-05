export interface IOwnerResponseDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  ownerStatus: "pending" | "approved" | "rejected";
  blocked: boolean;
  createdAt: string;
}

export interface IOwnerListResponseDTO {
  owners: IOwnerResponseDTO[];
}

export interface IOwnerResponseWrapperDTO {
  owner: IOwnerResponseDTO;
}
