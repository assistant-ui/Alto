import { LikeButton } from "alto-ui/kit";
import { useState } from "react";

export default function Like() {
  const [liked, setLiked] = useState(false);
  return <LikeButton liked={liked} count={liked ? 129 : 128} onChange={setLiked} />;
}
