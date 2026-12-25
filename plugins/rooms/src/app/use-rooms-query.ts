import { experimental_useRpcQuery } from "@get-bb/plugin-sdk/app";

import { roomsRpcContract } from "../shared/rooms.ts";

export function useRoomsQuery() {
  return experimental_useRpcQuery({
    contract: roomsRpcContract,
    method: "listRooms",
    input: null,
  });
}
