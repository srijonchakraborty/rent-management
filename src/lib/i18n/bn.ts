import { useT } from "./LocalizationProvider";

/** Bangla text for the rent screens, keyed by the English text. Missing entries fall back to English. */
const bn: Record<string, string> = {
  "Rent Management": "ভাড়া ব্যবস্থাপনা", "Dashboard": "ড্যাশবোর্ড", "Properties": "সম্পত্তি", "Units": "ইউনিট", "Owners": "মালিক", "Tenants": "ভাড়াটিয়া",
  "Leases": "চুক্তি", "Invoices": "বিল", "Payments": "পেমেন্ট", "Expenses": "খরচ", "Settlements": "মালিকের হিসাব", "Reports": "রিপোর্ট", "Team": "টিম",
  "Settings": "সেটিংস", "Audit history": "কার্যক্রমের ইতিহাস", "Profile": "প্রোফাইল", "Ownership": "মালিকানা", "Floors": "তলা",
  "Add": "যোগ করুন", "Edit": "সম্পাদনা", "Save": "সংরক্ষণ", "Cancel": "বাতিল", "Close": "বন্ধ", "Confirm": "নিশ্চিত করুন", "Search": "খুঁজুন", "Print": "প্রিন্ট",
  "Previous": "আগের", "Next": "পরের", "Retry": "আবার চেষ্টা", "Remove": "সরান", "Add row": "সারি যোগ", "Select...": "নির্বাচন করুন...", "All": "সব",
  "Nothing here yet": "এখনও কিছু নেই", "Name": "নাম", "Code": "কোড", "Type": "ধরন", "Address": "ঠিকানা", "City": "শহর", "District": "জেলা", "Postal code": "পোস্ট কোড",
  "Description": "বিবরণ", "Active": "সক্রিয়", "Status": "অবস্থা", "Phone": "ফোন", "Email": "ইমেইল", "Property": "সম্পত্তি", "Unit": "ইউনিট", "Floor": "তলা", "Level": "তলার নম্বর",
  "Bedrooms": "শোবার ঘর", "Bathrooms": "বাথরুম", "Area (sq ft)": "আয়তন (বর্গফুট)", "Default rent": "নির্ধারিত ভাড়া", "Emergency contact": "জরুরি যোগাযোগ", "Emergency phone": "জরুরি ফোন",
  "Owner": "মালিক", "Tenant": "ভাড়াটিয়া", "Lease": "চুক্তি", "Number": "নম্বর", "Start date": "শুরুর তারিখ", "End date": "শেষের তারিখ", "Monthly rent": "মাসিক ভাড়া", "Billing day": "বিলের দিন",
  "Due day": "পরিশোধের শেষ দিন", "Agreed deposit": "নির্ধারিত জামানত", "Deposit held": "জমা জামানত", "Notice (days)": "নোটিশ (দিন)", "Terms": "শর্তাবলি", "Monthly charges": "মাসিক চার্জ",
  "Amount": "পরিমাণ", "Activate": "চালু করুন", "Change rent": "ভাড়া পরিবর্তন", "Renew": "নবায়ন", "Terminate": "সমাপ্ত", "Deposit": "জামানত", "From month": "যে মাস থেকে", "Reason": "কারণ", "Date": "তারিখ", "Note": "নোট",
  "Generate monthly invoices": "মাসিক বিল তৈরি", "Month": "মাস", "Items": "বিবরণী", "Quantity": "পরিমাণ/ইউনিট", "Unit price": "একক মূল্য", "Discount": "ছাড়", "Issue date": "বিলের তারিখ", "Due date": "শেষ তারিখ",
  "Total": "মোট", "Paid": "পরিশোধিত", "Balance": "বকেয়া", "Credit note": "ক্রেডিট নোট", "Credited": "ক্রেডিট", "Void": "বাতিল করুন", "Invoice": "বিল", "Money receipt": "ভাড়ার রসিদ", "Receipt": "রসিদ", "Overdue only": "শুধু বকেয়া",
  "Method": "মাধ্যম", "Reference": "রেফারেন্স", "Verify": "যাচাই করুন", "Apply credit": "ক্রেডিট ব্যবহার", "Reverse": "ফেরত এন্ট্রি", "Refund": "ফেরত", "Unused credit": "অব্যবহৃত ক্রেডিট", "Received from": "যার কাছ থেকে", "Applied to": "যে বিলে",
  "Category": "খাত", "Charge to one owner": "নির্দিষ্ট মালিকের খরচ", "Share": "অংশ", "Shares (%)": "অংশ (%)", "Effective from": "কার্যকর তারিখ", "Effective to": "শেষ তারিখ", "Applies to": "প্রযোজ্য", "Set ownership": "মালিকানা নির্ধারণ",
  "Prepare settlement": "হিসাব তৈরি", "Settle up to": "যে তারিখ পর্যন্ত", "Income": "আয়", "Management fee": "ব্যবস্থাপনা ফি", "Net payable": "প্রদেয়", "Approve": "অনুমোদন", "Mark paid": "পরিশোধিত চিহ্নিত", "Statement": "বিবরণী", "Preview": "প্রিভিউ",
  "Billed": "বিল করা", "Collected": "আদায়", "Outstanding": "বকেয়া", "Overdue": "মেয়াদোত্তীর্ণ", "Net": "নিট", "Billed this month": "এ মাসের বিল", "Collected this month": "এ মাসের আদায়", "Expenses this month": "এ মাসের খরচ",
  "Occupied units": "ভাড়া হওয়া ইউনিট", "Payments to verify": "যাচাই বাকি", "Settlements in progress": "চলমান হিসাব", "Leases ending soon": "শিগগির শেষ হবে", "From": "থেকে", "To": "পর্যন্ত", "Export CSV": "CSV ডাউনলোড",
  "Role": "ভূমিকা", "Member": "সদস্য", "Assigned properties": "নির্ধারিত সম্পত্তি", "Organization": "প্রতিষ্ঠান", "Create organization": "প্রতিষ্ঠান তৈরি", "Timezone": "টাইমজোন", "Owner income is based on": "মালিকের আয়ের ভিত্তি",
  "Management fee (%)": "ব্যবস্থাপনা ফি (%)", "Prorate part months": "আংশিক মাসে আনুপাতিক ভাড়া", "Action": "কাজ", "Record": "রেকর্ড", "Time": "সময়", "Saved": "সংরক্ষিত হয়েছে",
  "available": "খালি", "occupied": "ভাড়া হয়েছে", "reserved": "সংরক্ষিত", "maintenance": "মেরামত", "inactive": "নিষ্ক্রিয়", "draft": "খসড়া", "active": "সক্রিয়", "expired": "মেয়াদ শেষ", "terminated": "সমাপ্ত", "issued": "ইস্যু", "partial": "আংশিক",
  "paid": "পরিশোধিত", "void": "বাতিল", "overdue": "মেয়াদোত্তীর্ণ", "pending": "যাচাই বাকি", "completed": "সম্পন্ন", "reversed": "ফেরত", "approved": "অনুমোদিত", "cancelled": "বাতিল", "cash": "নগদ", "bank": "ব্যাংক", "bkash": "বিকাশ", "nagad": "নগদ (Nagad)", "other": "অন্যান্য",
  "rent": "ভাড়া", "electricity": "বিদ্যুৎ", "water": "পানি", "gas": "গ্যাস", "service": "সার্ভিস চার্জ", "late_fee": "বিলম্ব ফি", "received": "গৃহীত", "refunded": "ফেরত", "deducted": "কর্তন", "collected": "আদায় করা ভাড়া", "billed": "বিল করা ভাড়া",
  "residential": "আবাসিক", "commercial": "বাণিজ্যিক", "mixed": "মিশ্র", "flat": "ফ্ল্যাট", "house": "বাড়ি", "shop": "দোকান", "office": "অফিস", "admin": "অ্যাডমিন", "manager": "ম্যানেজার", "accountant": "হিসাবরক্ষক", "viewer": "দর্শক", "owner": "মালিক", "tenant": "ভাড়াটিয়া", "Rent": "ভাড়া"
};

export function useTx() {
  const { language } = useT();
  return { language, tx: (text: string) => (language.startsWith("bn") ? bn[text] ?? text : text) };
}
