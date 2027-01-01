"""Review the complete profile-branch export before downloading its workbook."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .schemas import BillingStudent

BankBranch = Literal['MSA', 'MSB']


class BankExportPreviewRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    collection_month: str = Field(pattern=r'^\d{4}-(0[1-9]|1[0-2])$')
    branch: BankBranch
    exclude_ids: list[str] = Field(default_factory=list, max_length=2000)
    combine_ids: list[str] = Field(default_factory=list, max_length=2000)
    family_informed: bool = False


class BankExportRequest(BankExportPreviewRequest):
    expected_content_hash: str = Field(pattern=r'^[a-f0-9]{64}$')


class BankExportIssue(BaseModel):
    code: str
    message: str
    student_id: int | None = None


class Allocation(BaseModel):
    payment_id: str
    payment_version: int
    amount: str
    method: Literal['manual', 'autopay']
    coverage_from: str
    coverage_through: str


class CollectionChoice(BaseModel):
    student: BillingStudent
    current: Allocation
    earlier: list[Allocation]
    requires_combination: bool


class BankExportRow(BaseModel):
    allocations: list[Allocation] = Field(default_factory=list, exclude_if=lambda v: not v)

    def parts(self):
        if not self.allocations:
            return [self]
        return [self.model_copy(update={'payment_id': a.payment_id, 'payment_version': a.payment_version,
                                        'amount': a.amount, 'allocations': []}) for a in self.allocations]

    payment_id: str
    payment_version: int
    student: BillingStudent
    # Empty values are shown only in a blocked preview with a matching issue.
    contract_no: str
    amount: str | None


class BankExportPreview(BaseModel):
    replaces_run_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    collection_month: str
    branch: BankBranch
    payment_count: int
    choices: list[CollectionChoice] = Field(default_factory=list, exclude_if=lambda v: not v)
    excluded_claimed_count: int = 0
    total_amount: str | None
    content_hash: str
    filename: str
    rows: list[BankExportRow]
    issues: list[BankExportIssue]
    can_download: bool
