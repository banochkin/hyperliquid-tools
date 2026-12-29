"""The key of the test wallet. `address` prints its address; `sign` reads EIP-712 JSON on
stdin and prints the signature. The key is made once, kept in key.txt and holds no funds."""
import json
import os
import sys

from eth_account import Account

key_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "key.txt")
if not os.path.exists(key_file):
    with open(key_file, "w") as f:
        f.write(Account.create().key.hex())
with open(key_file) as f:
    account = Account.from_key(f.read().strip())

if sys.argv[1:] == ["address"]:
    print(account.address)
elif sys.argv[1:] == ["sign"]:
    signed = Account.sign_typed_data(account.key, full_message=json.load(sys.stdin))
    print("0x" + signed.signature.hex().removeprefix("0x"))
else:
    sys.exit("usage: sign.py address | sign")
