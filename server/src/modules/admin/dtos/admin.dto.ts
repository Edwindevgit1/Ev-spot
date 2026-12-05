export interface IOwnerResponseDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  ownerStatus: "pending" | "approved";
  createdAt: string;
}

export interface IOwnerListResponseDTO {
  owners: IOwnerResponseDTO[];
}

export interface IOwnerResponseWrapperDTO {
  owner: IOwnerResponseDTO;
}
