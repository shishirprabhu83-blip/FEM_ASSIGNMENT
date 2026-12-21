"""Error type raised for any problem the user has to fix in the model."""


class FEMError(Exception):
    """A modelling or numerical error with a message and a suggested fix.

    The API turns this into an HTTP 422 response of the form
    {"error": message, "fix": fix, "code": code}.
    """

    def __init__(self, message: str, fix: str = "", code: str = "fem_error"):
        super().__init__(message)
        self.message = message
        self.fix = fix
        self.code = code

    def to_dict(self) -> dict:
        return {"error": self.message, "fix": self.fix, "code": self.code}
