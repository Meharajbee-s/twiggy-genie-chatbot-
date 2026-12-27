export function healthCheck(req, res) {
  res.json({
    status: "ok",
    message: "Twiggy Genie API is running"
  });
}